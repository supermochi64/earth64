// Trump: a friendly toy caricature in the SM64 style. A sculpted golden hair wave rolled forward over the forehead,
// the sides combed back in one clean volume; a slightly orange-tan face with soft jowls, friendly blue eyes under
// heavy lids and pale brows, a small pursed smile; a chunky build in a dark navy suit with lapels and padded
// shoulders, white shirt, a long red tie, black shoes. No logos, hats or slogans.
// LODs (meta.lods 3): 0 high, 1 medium (the same head, a cheaper body), 2 low (a cheap head with floating eye decals).
import { Character, snap16, Shape, blob, blobSurface, tube, merge, hex, norm, smooth, add, adopt } from '../modelkit/kit.mjs';
import { arms, legs, mitts, shoes2, ear, eyePatches, floatPatch, faceStrip, hairShell2, hairline, SHOWN_EYES, SLOT, hips as hipsOf } from '../modelkit/body.mjs';
import { eyeTexture32 } from '../modelkit/face.mjs';

export const meta = { id: 'trump', name: 'TRUMP', voice: { pitch: 0.85 }, lods: 3 };

export const COLORS = {
  skin: snap16(hex(0xf2a66c)), skinShade: hex(0xe8945c), earIn: hex(0xd0804e), lip: hex(0xd8826a), mouth: hex(0x9c4a40),
  hair: hex(0xf0bc44), hairLite: hex(0xfbdc84), hairDark: hex(0xcc8e30),
  suit: hex(0x1f2b4f), suitDark: hex(0x16203c), trousers: hex(0x1b2442), shirt: hex(0xf6f6f2), tie: hex(0xd0202a), tieDark: hex(0xa8161f),
  button: hex(0x10162a), shoe: hex(0x18181c), sole: hex(0x070708),
};

const MEMO = new Map();
const once = (k, f) => (MEMO.has(k) ? MEMO.get(k) : (MEMO.set(k, f()), MEMO.get(k)));

// ------------------------------------------------------------------------------------------------ the head
const hc = [0, 454, 10], hr = [128, 114, 112];
// a broad face: soft jowls low at the sides, a fuller chin
const skullF = (d) => 1 + 0.22 * smooth(0.0, -0.65, d[1]) * smooth(0.2, 0.8, Math.abs(d[0])) * smooth(-0.4, 0.4, d[2]) + 0.05 * smooth(0.2, -0.9, d[1]) - 0.04 * smooth(0.4, 1, d[1]);
const hairC = [0, 474, -8], hairR = [134, 126, 132];
const HL = hairline([[0, 0.74], [35, 0.64], [60, 0.34], [90, -0.02], [130, -0.4], [180, -0.55]]);
const underHair = (m) => { const d = norm([(m[0] - hairC[0]) / hairR[0], (m[1] - hairC[1]) / hairR[1], (m[2] - hairC[2]) / hairR[2]]); return d[1] - HL(Math.atan2(d[0], d[2])); };
const EYE = { c: [44, 472], rx: 56, ry: 50 };
const LOOK = (C) => ({
  rx: 25, ry: 23, iris: [62, 116, 186], irisR: 12, irisIn: 1, irisDown: 0.5, outline: [60, 34, 20], skin: C.skin.map((x) => Math.round(x * 255)),
  brow: [186, 138, 60], browY: 33, browW: 25, browT: 6, browArch: 6, browTilt: -1.5, rim: 2.8, lidLine: 0.58,
});

// the swoop's non-radial volume (hairShell2 offset): the front rises and curls a little forward at the crest,
// the upper sides widen, the top slopes down to the back; the peak a little to his right
const OFFSET = (d) => {
  // a loaf: the whole upper part rises (more at the front, so the top slopes down to the back), the crest at the top
  // front curls forward, the upper sides widen; ridges ripple across the top (they catch the light in facets)
  const g = (0.4 + 0.6 * smooth(-0.85, 0.55, d[2])) * (1 - 0.15 * d[0]), up = smooth(0.12, 0.7, d[1]);
  const crest = smooth(0.55, 0.95, d[2]) * Math.exp(-(((d[1] - 0.6) / 0.22) ** 2));
  const ripple = 5 * Math.cos((d[0] * 1.2 + d[2] * 1.6) * Math.PI * 1.7) * smooth(0.5, 0.85, d[1]);
  return [-6 * g * up + 18 * d[0] * smooth(0.1, 0.6, d[1]), 60 * g * up + ripple, 26 * crest];
};

function hair(C, q) {
  // the swoop: the hair rises high ABOVE the forehead (a near-vertical front, no brim over the brows), peaks a little
  // to his right of centre and sweeps across and back over the crown; the sides combed back in one volume.
  // Non-radial volume (OFFSET) so the front rises instead of jutting forward (a forward lip reads as a cap's brim).
  const ridges = (d) => (q.lo ? 0 : Math.cos((d[0] * 1.3 - d[2] * 2.2) * Math.PI * 1.6) * smooth(0.35, 0.8, d[1]));
  const shell = hairShell2(hairC, hairR, HL, {
    seg: q.shellSeg, rings: q.shellRings, col: C.hair, tuck: 0.8, drop: 0.12,
    extra: (d) => 0.03 * smooth(0, 0.9, d[1]) + 0.13 * smooth(0.45, 0.9, Math.abs(d[0])) * smooth(-0.45, 0.1, d[1]) * smooth(0.75, 0.2, d[1]),
    offset: OFFSET,
  }).paint((m) => {
    const d = norm([(m[0] - hairC[0]) / hairR[0], (m[1] - hairC[1]) / hairR[1], (m[2] - hairC[2]) / hairR[2]]);
    if (m[1] > 600 || (m[1] > 575 && ridges(d) > 0.4)) return C.hairLite;
    return d[1] < 0.1 && d[2] < 0.4 ? C.hairDark : C.hair;
  });
  // the swoop's front: a thick wave lying across the top of the forehead, rising from his right temple to his left,
  // overhanging a little (its underside sits on the hairline, well above the brows), the light on its upper side
  const wave = tube(q.lo ? [[[-86, 566, 58], [26, 18]], [[0, 606, 86], [40, 28]], [[76, 612, 56], [28, 20]]]
    : [[[-92, 562, 52], [22, 14]], [[-58, 588, 74], [34, 20]], [[0, 608, 82], [42, 23]], [[50, 618, 74], [40, 22]], [[80, 612, 48], [26, 15]]],
  { seg: q.rollSeg, col: C.hair, capRings: [1, 1], side: [0, 1, 0] }).paint((m) => (m[1] > 618 ? C.hairLite : C.hair));
  return merge(shell, wave);
}

function face(C, surf, nrm, q) {
  const nose = blob([0, 434, hc[2] + hr[2] + 8], [25, 26, 25], { seg: q.lo ? 5 : 6, rings: q.lo ? 2 : 3, col: C.skinShade, f: (d) => 1 + 0.12 * Math.max(0, -d[1]) });
  const e = q.lo ? blob([hr[0] - 2, 448, -6], [14, 32, 22], { seg: 4, rings: 2, col: C.skinShade }) : ear([hr[0] - 6, 448, -6], [14, 32, 22], C.skinShade, C.earIn, { seg: 5 });
  const neck = tube([[[0, 330, 0], 56], [[0, 378, 4], 60]], { seg: q.lo ? 5 : 6, col: C.skin, capRings: [0, 0], ends: ['flat', 'open'] });
  // a small pursed smile: a dark upper line and a fuller lower lip
  const upper = faceStrip(surf, nrm, [[-25, 406], [-12, 400.5], [0, 399.5], [12, 400.5], [25, 406]], [2.8, 4, 4.4, 4, 2.8], C.mouth, 1.4);
  const lower = faceStrip(surf, nrm, [[-14, 395], [0, 391.5], [14, 395]], [3, 5.4, 3], C.lip, 1.5);
  return q.lo ? merge(nose, e, e.mirrorX(), neck, upper) : merge(nose, e, e.mirrorX(), neck, upper, lower);
}

function head(C, lod) {
  return once('head' + (lod === 2 ? 2 : 0), () => {
    const { surf, nrm } = blobSurface(hc, hr, skullF);
    const q = lod === 2 ? { lo: true, seg: 8, rings: 5, shellSeg: 9, shellRings: 5, rollSeg: 4 }
      : { seg: 12, rings: 7, shellSeg: 13, shellRings: 6, rollSeg: 6 };
    let skull = blob(hc, hr, { seg: q.seg, rings: q.rings, col: C.skin, f: skullF });
    skull = skull.cut((m, P) => P.every((p) => underHair(p) > 0.7));
    const extras = merge(face(C, surf, nrm, q), hair(C, q));
    if (lod !== 2) {
      const { head: skin, patch, rect } = eyePatches(skull, surf, nrm, { ...EYE, col: C.skin });
      return { base: merge(skin, extras), patch, rect, surf, nrm };
    }
    const hi = head(C, 0);
    return { base: merge(skull, extras), patch: floatPatch(surf, nrm, hi.rect, C.skin, { n: 2, lift: 2.5 }), rect: hi.rect, surf, nrm };
  });
}

const eyeTex = (C, rect) => once('tex', () => {
  const k = 32 / (2 * rect.half), map = { cx: (EYE.c[0] - (rect.ctr[0] - rect.half)) * k, cy: (rect.ctr[1] + rect.half - EYE.c[1]) * k, k };
  return Object.fromEntries(SHOWN_EYES.map((e) => [e, { ...eyeTexture32(e, LOOK(C), map), name: 'eye_' + e }]));
});

/** the model as a modelkit Character (statue shapes hung on Mario's parts), for the previews */
export function character({ lod = 0 } = {}) {
  const C = COLORS, ch = new Character('trump', 'Trump');

  const H = head(C, lod), tex = eyeTex(C, head(C, 0).rect);
  const patches = once('patches' + (lod === 2 ? 2 : 0), () => Object.fromEntries(SHOWN_EYES.map((e) => [e, new Shape(H.patch.v, H.patch.t, { tex: tex[e], texMode: 'blend' })])));
  for (const e of SHOWN_EYES) { const slot = `mario_cap_on_eyes_${e}`; ch.put(slot, 'head', H.base); ch.put(slot, 'head', patches[e]); }

  // ---------------------------------------------------------------------------------------------- body
  // tiers: the torso high (LOD 0) or medium (LODs 1 and 2 share it); the hips one for all; limbs high or low
  const tier = lod === 0 ? 0 : 1;
  const torso = once('torso' + tier, () => {
    // a chunky suit jacket with a belly and padded shoulders; the white shirt shows in a V between the lapels
    const tc = [0, 290, 10], tr = [112, 86, 94];
    const torsoF = (d) => 1 + 0.16 * smooth(0.0, 0.8, d[2]) * smooth(0.5, -0.5, d[1]) - 0.04 * smooth(0.3, 1, d[1]) + 0.08 * smooth(0.2, 0.7, d[1]) * smooth(0.5, 0.9, Math.abs(d[0]));
    const T = blobSurface(tc, tr, torsoF);
    const tieN = (q) => norm(add(T.nrm(q), [0, -0.15, 0.9]));
    const parts = [blob(tc, tr, { seg: tier ? 8 : 10, rings: tier ? 5 : 6, col: C.suit, f: torsoF }),
      faceStrip(T.surf, T.nrm, [[0, 360], [0, 340], [0, 312], [0, 290]], [42, 32, 18, 1], C.shirt, 1.6, 10),
      faceStrip(T.surf, tieN, [[0, 352], [0, 332]], [14, 10], C.tieDark, 6, 14),
      faceStrip(T.surf, tieN, tier ? [[0, 333], [0, 256], [0, 212]] : [[0, 333], [0, 300], [0, 256], [0, 226], [0, 212]], tier ? [9, 18, 19] : [9, 14, 18, 19, 19], C.tie, 5, 13),
      tube([[[0, 346, 4], [54, 50]], [[0, 366, 12], [50, 46]]], { seg: tier ? 6 : 8, col: C.shirt, capRings: [0, 0], ends: ['open', 'open'] })];
    // lapels: darker slabs along the V, wide at the chest, closing at the waist
    const lapel = (sx) => faceStrip(T.surf, T.nrm, tier ? [[sx * 44, 356], [sx * 30, 304], [sx * 16, 278]] : [[sx * 44, 356], [sx * 42, 336], [sx * 30, 304], [sx * 16, 278]], tier ? [9, 11, 3] : [9, 13, 11, 3], C.suitDark, 2.6, 11);
    parts.push(lapel(1), lapel(-1));
    if (!tier) for (const y of [262, 236]) { const p = T.surf([0, y, 200]); parts.push(blob(add(p, [-26, 0, 2]), [6, 6, 4], { seg: 5, rings: 2, col: C.button })); }
    return merge(...parts);
  });
  ch.put(SLOT.torso, 'torso', torso);
  ch.put(SLOT.butt, 'butt', once('hips', () => {
    // the long tie goes on past the belt: its tip hangs over the trousers (on the hips, so it moves with them)
    const Hs = blobSurface([0, 210, 0], [100, 66, 86]), tipN = (q) => norm(add(Hs.nrm(q), [0, 0.1, 0.9]));
    // (finer hips so the faceted front stays close to the smooth surface the tie is laid on: a coarse hip blob sags
    // ~10 units between its rings and the tie stood off it like a flag from the side)
    return merge(hipsOf([0, 210, 0], [100, 66, 86], { hemY: 222, top: C.suit, bottom: C.trousers, seg: 10, ringsTop: 2, ringsBottom: 4 }),
      faceStrip(Hs.surf, tipN, [[0, 230], [0, 212], [0, 194], [0, 184]], [19, 19, 13, 1], C.tie, 2.4, 16));
  }));

  adopt(ch, once('limbs' + tier, () => {
    const t = new Character('trump', 'Trump'), lo = tier === 1;
    arms(t, { upper: [41, 36], fore: [36, 33], col: C.suit, cuff: { col: C.shirt, at: 0.8 }, seg: lo ? 5 : 6 });
    mitts(t, { col: C.skin, size: 1.26, seg: lo ? 6 : 8, rings: 4, thumbSeg: lo ? 4 : 5 });
    legs(t, { thigh: [50, 44], shin: [42, 40], col: C.trousers, hem: { r: 43, at: 1.02 }, seg: lo ? 5 : 6 });
    shoes2(t, { len: 176, w: 92, h: 54, fwd: 34, col: C.shoe, soleCol: C.sole, soleH: 13, plug: 30, plugCol: C.trousers, rings: lo ? 3 : 4, seg: lo ? 6 : 8 });
    return t.slots;
  }));
  return ch;
}

/** the model contract (docs/CHARACTERS.md): { dls: { key: Mesh[] } }, meshes in part-local space */
export const build = ({ lod = 0 } = {}) => character({ lod }).export();
