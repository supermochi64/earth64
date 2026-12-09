// Elon: a friendly toy caricature in the SM64 style. Short dark-brown hair, short at the sides with volume on top
// swept up and back from a slightly receding hairline; a longish face with a strong square jaw, heavy straight brows,
// relaxed half-lidded eyes and a slight lopsided smirk; a lankier build in a plain black T-shirt, dark jeans and black
// boots. No logos or text anywhere.
// LODs (meta.lods 3): 0 high, 1 medium (the same head, a cheaper body), 2 low (a cheap head with floating eye decals).
import { Character, snap16, Shape, blob, blobSurface, tube, merge, hex, norm, smooth, adopt } from '../modelkit/kit.mjs';
import { arms, legs, mitts, shoes2, ear, eyePatches, floatPatch, faceStrip, hairShell2, hairTufts, hairline, SHOWN_EYES, SLOT, hips as hipsOf } from '../modelkit/body.mjs';
import { eyeTexture32 } from '../modelkit/face.mjs';

export const meta = { id: 'elon', name: 'ELON', voice: { pitch: 1.05 }, lods: 3 };

export const COLORS = {
  skin: snap16(hex(0xf3c9a8)), skinShade: hex(0xe8b694), earIn: hex(0xd49a7c), mouth: hex(0x9c4a44),
  hair: hex(0x684430), hairLite: hex(0x8a5e3e), hairDark: hex(0x4c3222),
  shirt: hex(0x2a2a30), shirtDark: hex(0x1a1a1e), jeans: hex(0x2f4466), jeansDark: hex(0x26385a),
  boot: hex(0x1c1a1a), sole: hex(0x0a0a0a),
};

const MEMO = new Map();
const once = (k, f) => (MEMO.has(k) ? MEMO.get(k) : (MEMO.set(k, f()), MEMO.get(k)));

// ------------------------------------------------------------------------------------------------ the head
// a longer head: a broad square jaw, a little brow ridge, the chin forward
const hc = [0, 456, 8], hr = [116, 130, 104];
const skullF = (d) => 1 + 0.2 * smooth(0.05, -0.6, d[1]) * smooth(0.25, 0.75, Math.abs(d[0])) - 0.05 * smooth(-0.75, -1, d[1])
  + 0.08 * smooth(0, 0.8, d[2]) * smooth(-0.45, -0.85, d[1]) + 0.04 * smooth(0.6, 0.9, d[2]) * smooth(0.05, 0.25, d[1]) * smooth(0.45, 0.25, d[1]) - 0.03 * smooth(0.5, 1, d[1])
  + 0.09 * smooth(-0.55, -0.92, d[1]) * smooth(0.55, 0.1, Math.abs(d[0])) * smooth(0, 0.6, d[2]);   // a square chin, forward
const hairC = [0, 462, 2], hairR = [120, 136, 110];
// receding at the temples: the hairline climbs either side of the front
const HL = hairline([[0, 0.62], [22, 0.76], [42, 0.74], [70, 0.4], [100, 0.14], [135, -0.26], [180, -0.44]]);
const underHair = (m) => { const d = norm([(m[0] - hairC[0]) / hairR[0], (m[1] - hairC[1]) / hairR[1], (m[2] - hairC[2]) / hairR[2]]); return d[1] - HL(Math.atan2(d[0], d[2])); };
const EYE = { c: [38, 474], rx: 52, ry: 46 };
const LOOK = (C) => ({
  rx: 23, ry: 20, iris: [92, 120, 134], irisR: 10.5, irisIn: 1, outline: [40, 28, 22], skin: C.skin.map((x) => Math.round(x * 255)),
  brow: [70, 46, 30], browY: 30, browW: 24, browT: 5.5, browArch: 3.5, browTilt: 0.5, rim: 2.6, lidLine: 0.5,
});

// the hair's non-radial volume (hairShell2 offset): a quiff rising at the front centre, swept back; tight sides
const QUIFF = (d) => {
  const f = smooth(0.1, 0.85, d[2]) * smooth(0.5, 0.88, d[1]) * smooth(0.85, 0.15, Math.abs(d[0]));
  return [0, 50 * f + 6 * smooth(0.6, 1, d[1]), 16 * f];
};
// [azimuth, elevation, half length, half width, lift]: short textured hair, sunk into the shell (tips, not spikes)
const TUFTS_HI = [[-16, 76, 30, 22, -6], [22, 78, 30, 22, -6], [-150, 52, 26, 20, -5], [150, 52, 26, 20, -5], [180, 70, 26, 22, -5]];
const TUFTS_LO = [[-14, 54, 30, 24, -2], [16, 54, 30, 24, -2]];
const shellK = (d) => 1 + 0.02 * smooth(0.3, 1, d[1]);

function hair(C, q) {
  // short at the sides and back (close to the skull), a quiff rising at the front, a slightly thin crown
  const shell = hairShell2(hairC, hairR, HL, {
    seg: q.shellSeg, rings: q.shellRings, col: C.hair, tuck: 0.88,
    extra: (d) => shellK(d) - 1 + (q.lo ? 0 : 0.025 * Math.cos(d[0] * Math.PI * 4.2) * smooth(0.4, 0.85, d[1])),
    offset: QUIFF,
  }).paint((m) => {
    const d = norm([(m[0] - hairC[0]) / hairR[0], (m[1] - hairC[1]) / hairR[1], (m[2] - hairC[2]) / hairR[2]]);
    return d[1] > 0.7 && d[2] > 0.2 ? C.hairLite : d[1] < 0.2 ? C.hairDark : C.hair;
  });
  const tufts = hairTufts(hairC, hairR, q.lo ? TUFTS_LO : TUFTS_HI, {
    k: shellK, offset: QUIFF, seg: q.lo ? 4 : 5, thick: 9,
    col: (m, c) => (m[1] > c[1] + 3 ? C.hairLite : C.hair),
  });
  return merge(shell, ...tufts);
}

function face(C, surf, nrm, q) {
  // a longer, straighter nose
  const nose = blob([0, 438, hc[2] + hr[2] + 6], [17, 30, 22], { seg: q.lo ? 5 : 6, rings: q.lo ? 2 : 3, col: C.skinShade, f: (d) => 1 + 0.15 * Math.max(0, -d[1]) * Math.max(0, d[2]) });
  const e = q.lo ? blob([hr[0] - 2, 452, -6], [13, 30, 20], { seg: 4, rings: 2, col: C.skinShade }) : ear([hr[0] - 5, 452, -6], [15, 34, 23], C.skinShade, C.earIn, { seg: 5 });
  const neck = tube([[[0, 326, 0], 48], [[0, 380, 4], 52]], { seg: q.lo ? 5 : 6, col: C.skin, capRings: [0, 0], ends: ['flat', 'open'] });
  // a slight lopsided smirk: the corner on his left rises
  const mouth = faceStrip(surf, nrm, [[-44, 406], [-24, 397], [0, 393], [24, 397], [42, 406], [52, 415]], [2.4, 3.4, 3.8, 3.6, 3, 2.2], C.mouth, 1.4);
  return merge(nose, e, e.mirrorX(), neck, mouth);
}

function head(C, lod) {
  return once('head' + (lod === 2 ? 2 : 0), () => {
    const { surf, nrm } = blobSurface(hc, hr, skullF);
    const q = lod === 2 ? { lo: true, seg: 8, rings: 5, shellSeg: 9, shellRings: 5, rollSeg: 4 } : { seg: 12, rings: 8, shellSeg: 13, shellRings: 6, rollSeg: 6 };
    let skull = blob(hc, hr, { seg: q.seg, rings: q.rings, col: C.skin, f: skullF });
    skull = skull.cut((m, P) => P.every((p) => underHair(p) > 0.36));
    const extras = merge(face(C, surf, nrm, q), hair(C, q));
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
  const C = COLORS, ch = new Character('elon', 'Elon');
  const H = head(C, lod), tex = eyeTex(C, head(C, 0).rect);
  const patches = once('patches' + (lod === 2 ? 2 : 0), () => Object.fromEntries(SHOWN_EYES.map((e) => [e, new Shape(H.patch.v, H.patch.t, { tex: tex[e], texMode: 'blend' })])));
  for (const e of SHOWN_EYES) { const slot = `mario_cap_on_eyes_${e}`; ch.put(slot, 'head', H.base); ch.put(slot, 'head', patches[e]); }

  // ---------------------------------------------------------------------------------------------- body
  const tier = lod === 0 ? 0 : 1;
  ch.put(SLOT.torso, 'torso', once('torso' + tier, () => {
    // a lean torso in a plain black T-shirt (broad shoulders, no belly), a round ribbed crew neck
    const torso = blob([0, 294, 4], [94, 84, 74], {
      seg: tier ? 8 : 10, rings: tier ? 5 : 6, col: C.shirt,
      f: (d) => 1 + 0.08 * smooth(0.2, 0.7, d[1]) * smooth(0.3, 0.9, Math.abs(d[0])) - 0.06 * smooth(0, -0.8, d[1]),
    });
    const crew = tube([[[0, 350, 2], [46, 42]], [[0, 366, 8], [44, 40]]], { seg: tier ? 7 : 9, col: C.shirtDark, capRings: [0, 0], ends: ['open', 'open'] });
    return merge(torso, crew);
  }));
  ch.put(SLOT.butt, 'butt', once('hips', () => hipsOf([0, 212, -2], [88, 62, 74], { hemY: 236, top: C.shirt, bottom: C.jeans, seg: 8 })));

  adopt(ch, once('limbs' + tier, () => {
    const t = new Character('elon', 'Elon'), lo = tier === 1;
    // short sleeves: black upper arm with a sleeve cuff, bare forearms
    arms(t, { upper: [35, 27], fore: [27, 24], col: C.shirt, foreCol: C.skin, sleeve: 0.62, seg: lo ? 5 : 6 });
    mitts(t, { col: C.skin, size: 1.2, seg: lo ? 6 : 8, rings: 4, thumbSeg: lo ? 4 : 5 });
    legs(t, { thigh: [43, 36], shin: [34, 32], col: C.jeans, hem: { r: 35, at: 0.96 }, seg: lo ? 5 : 6 });
    shoes2(t, { len: 166, w: 86, h: 66, fwd: 26, col: C.boot, soleCol: C.sole, soleH: 15, plug: 32, plugCol: C.boot, rings: lo ? 3 : 4, seg: lo ? 6 : 8, toeUp: 0.05 });
    return t.slots;
  }));
  return ch;
}

/** the model contract (docs/CHARACTERS.md): { dls: { key: Mesh[] } }, meshes in part-local space */
export const build = ({ lod = 0 } = {}) => character({ lod }).export();
