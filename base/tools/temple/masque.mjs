// The party's masked fighters (e64t_party.c): crazy costumes -- latex, harnesses, rubber masks -- and their host in a
// horse head. Jointed like the wing's foes (HUMAN rig, e64t_rig.c), plus two switched parts: the sabre in the right
// fist (pose `hide` bit 0) and the sheathed one on the left hip (bit 1). Every piece of costume hangs on a bone (the
// masks on the head, the harness on the torso, the cape on the torso, the belt on the hips). Content rules
// (docs/knowledge/landmarks/lsj_temple_easter_egg.md): adults, fully clothed, anonymous behind their masks -- nobody
// real, no insignia, no symbols; no restraints, nothing sexual (a brief kiss at the start, no more).
import { Room } from './kit.mjs';
import { hex } from '../../../tools/landmarks/lib/tex.mjs';
import { box, prism, lathe as latheRaw, dome, beam } from '../../../tools/landmarks/lib/shapes.mjs';
// (shapes.mjs's lathe wants its profile bottom to top: written top down, the faces point inward and cull from outside)
// (FAR: the far version of the fighters (build.mjs `far`, drawn past FAR_AT): the same shapes with fewer sides and
//  rings, the small details left out -- a fighter in the ring is ~50 px tall on the N64's 240 lines)
let FAR = false;
export const FAR_AT = 760;     // (the duel's eye is ~1150 behind Mario: the near fighter only between him and the eye, and close)
const sg = (n) => (FAR ? Math.max(4, Math.round(n * 0.6)) : n);
const rg = (n) => (FAR ? Math.max(1, n - 1) : n);
const lathe = (M, mat, prof, o = {}) => latheRaw(M, mat, prof[0][1] > prof[prof.length - 1][1] ? [...prof].reverse() : prof, { ...o, segs: sg(o.segs || 24) });
import { HUMAN } from './actors.mjs';

const AMB = { neutral: true, ambTop: [0.62, 0.6, 0.68], ambBottom: [0.3, 0.26, 0.3], aoDist: 0.25, aoMin: 0.6 };


function limb(M, mat, y0, y1, r0, r1, n = 6, caps = false) {
  prism(M, mat, sg(n), r1, y1, y0, { r1: r0, top: caps ? mat : null, bottom: caps ? mat : null, a0: 30, smooth: true });
}
function lump(M, mat, x, y, z, rx, ry, rz, { segs = 5, rings = 1 } = {}) {
  M.with(() => {
    M.translate(x, y, z); M.scale(rx, ry, rz);
    dome(M, mat, 1, 1, 0, { segs: sg(segs), rings: rg(rings) });
    M.with(() => { M.scale(1, -1, 1); dome(M, mat, 1, 1, 0, { segs: sg(segs), rings: rg(rings) }); });
  });
}

// the sabre (part 'blade', at the fist): grip across the fist, a gold knuckle guard, the blade forward and a little up
function sabre(R, steel, gold, len = 0.92) {
  box(R, gold, -0.06, -0.012, 0.035, 0.06, 0.012, 0.06);                  // the cross guard
  beam(R, gold, [0, -0.03, -0.07], [0, -0.03, 0.05], 0.022, 0.018, { ends: true });   // the grip / pommel
  beam(R, gold, [0, -0.05, -0.07], [0, -0.06, 0.04], 0.008);               // the knuckle bow
  const tip = [0, 0.24 * len, 0.06 + 0.97 * len];
  beam(R, steel, [0, 0.0, 0.06], [0, tip[1] * 0.92, tip[2] * 0.95], 0.02, 0.014);
  R.tri(steel, { p: [-0.007, tip[1] * 0.92 + 0.012, tip[2] * 0.95] }, { p: [0.007, tip[1] * 0.92 + 0.012, tip[2] * 0.95] }, { p: tip });
  R.tri(steel, { p: [0.007, tip[1] * 0.92 - 0.012, tip[2] * 0.95] }, { p: [-0.007, tip[1] * 0.92 - 0.012, tip[2] * 0.95] }, { p: tip });
}
// the sheath at the hip (part 'sheath'): the scabbard down and back, the hilt up and forward
function sheathed(R, leather, gold) {
  beam(R, leather, [0, 0.0, 0.05], [0.03, -0.72, -0.3], 0.024, 0.018, { ends: true });
  box(R, gold, -0.006, -0.73, -0.32, 0.036, -0.69, -0.27);
  box(R, gold, -0.05, 0.0, 0.035, 0.05, 0.022, 0.06);
  beam(R, gold, [0, 0.01, 0.05], [0, 0.11, 0.17], 0.02, 0.016, { ends: true });
}
// ---------------------------------------------------------------------------------------- the costumes
// The party's crazy costumes (after reference pictures, adapted: adults, fully clothed, no restraints, nothing sexual).
// One model for all seven fighters (one body's vertices in ROM): its `grad` materials take each costume's colours per
// part group (0 upper: latex / skin, 1 lower: latex / denim, 2 straps: leather / red / gold -- e64t_geo_tint), and
// parts switched per costume (e64t_geo_costume) for what differs: the heads (a faceless helmet, a gas mask, a studded
// hood, a wrestler's mask, a dog-snout mask, the lady's cat hood, the host's horse head), the lady's torso, hips,
// arms and heels, the host's cape and epaulettes. The right limbs draw the left ones' lists (symmetric).
// No gaps: smooth lathed shells (normals averaged), each limb runs past its joint and ends in a round cap, the necks
// and masks reach down into the chest; the straps are laid on the body's own surface (bodySurf / layStrap).
// Gloss is baked (kit.mjs `gloss`): the latex highlights.
const PAL = {
  teal: [[110, 232, 255], [0, 20, 34]],
  black: [[128, 134, 152], [2, 2, 4]],
  plum: [[170, 128, 200], [6, 2, 10]],
  skin: [[255, 214, 178], [124, 70, 46]],
  tan: [[246, 190, 146], [104, 54, 32]],
  jeansK: [[84, 86, 100], [6, 6, 10]],
  jeansB: [[112, 142, 206], [8, 14, 32]],
  leather: [[120, 96, 84], [8, 5, 4]],
  red: [[255, 70, 90], [40, 0, 6]],
  gold: [[255, 236, 150], [86, 48, 6]],
};
export const COSTUMES = [
  { id: 0, name: 'teal latex, faceless helmet', pal: [PAL.teal, PAL.teal, PAL.leather] },
  { id: 1, name: 'black latex, gas mask', pal: [PAL.black, PAL.black, PAL.leather] },
  { id: 2, name: 'plum-black latex, studded hood', pal: [PAL.plum, PAL.plum, PAL.leather] },
  { id: 3, name: 'the brawler: harness, wrestler mask, black jeans', pal: [PAL.skin, PAL.jeansK, PAL.leather] },
  { id: 4, name: 'harness, dog-snout mask, blue jeans', pal: [PAL.tan, PAL.jeansB, PAL.leather] },
  { id: 5, name: 'the lady: glossy bodysuit, red straps, cat hood', pal: [PAL.black, PAL.black, PAL.red] },
  { id: 6, name: 'the host: horse head, gold-trimmed latex, cape', pal: [PAL.black, PAL.black, PAL.gold] },
].map((k) => ({ ...k, model: 'guest' }));
const C = (...ids) => ids.reduce((m, id) => m | (1 << id), 0);
const MEN = C(0, 1, 2, 3, 4, 6), LADY = C(5), HOST = C(6);

// the rig: the human's joints; under them the parts (joint null: they ride the joint) -- per costume where they
// differ, per colour group; the sabre in the right fist, the sheath at the left hip
const SWORDS = [
  { part: 'blade', joint: null, at: [0, -0.31, 0.02], parent: 'farm_r', show: 0 },
  { part: 'sheath', joint: null, at: [0.19, -0.02, 0.02], parent: 'pelvis', show: 1 },
];
export const MASQUE_RIG = [...HUMAN, ...SWORDS];
const P = (part, parent, group, costume = null, dl = null) => ({ part, joint: null, at: [0, 0, 0], parent, group, ...(costume != null ? { costume } : {}), ...(dl ? { dl } : {}) });
// (the straps, the bands, the buckles: drawn nearer the eye than this (build.mjs `near`); past it the fighter is ~80 px
//  tall and they are a few pixels -- the far ones in the ring cost their triangles for nothing)
const NEAR = 1300;
export const GUEST_RIG = [
  ...HUMAN,
  P('pelvis_m', 'pelvis', 1, MEN), P('pelvis_f', 'pelvis', 1, LADY), P('belt', 'pelvis', 2),
  P('torso_m', 'torso', 0, MEN), P('torso_f', 'torso', 0, LADY), P('harness_m', 'torso', 2, MEN), P('harness_f', 'torso', 2, LADY),
  P('cape', 'torso', null, HOST),
  P('neck', 'head', 0),
  ...['hd_helm', 'hd_gas', 'hd_hood', 'hd_lucha', 'hd_dog', 'hd_lady', 'hd_horse'].map((part, k) => P(part, 'head', null, C(k))),
  ...['l', 'r'].flatMap((s) => {
    const d = (n) => (s === 'r' ? n.replace(/_r(_|$)/, '_l$1') : null);
    return [
      P(`uarm_${s}_m`, `uarm_${s}`, 0, MEN, d(`uarm_${s}_m`)), P(`uarm_${s}_f`, `uarm_${s}`, 0, LADY, d(`uarm_${s}_f`)),
      P(`uband_${s}_m`, `uarm_${s}`, 2, MEN, d(`uband_${s}_m`)), P(`uband_${s}_f`, `uarm_${s}`, 2, LADY, d(`uband_${s}_f`)),
      P(`farm_${s}_m`, `farm_${s}`, 0, MEN, d(`farm_${s}_m`)), P(`farm_${s}_f`, `farm_${s}`, 0, LADY, d(`farm_${s}_f`)),
      P(`cuff_${s}`, `farm_${s}`, 2, MEN, d(`cuff_${s}`)),
      P(`thighp_${s}`, `thigh_${s}`, 1, null, d(`thighp_${s}`)), P(`tband_${s}`, `thigh_${s}`, 2, null, d(`tband_${s}`)),
      P(`shinp_${s}`, `shin_${s}`, 1, null, d(`shinp_${s}`)),
      P(`boot_${s}_m`, `shin_${s}`, null, MEN, d(`boot_${s}_m`)), P(`boot_${s}_f`, `shin_${s}`, null, LADY, d(`boot_${s}_f`)),
    ];
  }),
  ...SWORDS,
  P('edge', 'blade', null, HOST),
].map((j) => (/^(harness|belt|uband|cuff|tband)/.test(j.part) ? { ...j, near: NEAR } : j));

// a ball (an ellipsoid of two domes): smooth normals
function ball(R, mat, x, y, z, rx, ry = rx, rz = rx, segs = 7, rings = 2) { lump(R, mat, x, y, z, rx, ry, rz, { segs, rings }); }
// a round end on a limb (the elbow, the knee: what shows when the joint bends): a half ball pointing down
function capDown(R, mat, y, r, segs = 6) { R.with(() => { R.translate(0, y, 0); R.scale(r, -r, r); dome(R, mat, 1, 1, 0, { segs: sg(segs), rings: rg(2) }); }); }
// a smooth limb segment, 6 sides (its bands line up with it)
function seg(R, mat, y0, y1, r0, r1) { prism(R, mat, FAR ? 5 : 6, r1, y1, y0, { r1: r0, a0: 30, smooth: true }); }
// a band round a limb (y0..y1, radius r)
function band(R, mat, y0, y1, r, segs = 6, a0 = 30) { lathe(R, mat, [[r, y0], [r, y1]], { segs, a0, a1: a0 + 360 }); }
// a ring standing in the xy plane facing +z (a harness's O-ring): centre c, radius r, flat
function oring(R, mat, c, r, w = 0.007) {
  for (let k = 0; k < 8; k++) {
    const a = (k * Math.PI) / 4, b = ((k + 1) * Math.PI) / 4;
    const Q = (ang, rr) => [c[0] + rr * Math.cos(ang), c[1] + rr * Math.sin(ang), c[2]];
    R.quad(mat, Q(a, r - w), Q(b, r - w), Q(b, r + w), Q(a, r + w), { n: [0, 0, 1] });
  }
}
// a disc facing +z with its face at c (an eye lens, a filter's face): radius r, depth d (back from c), n sides
function disc(R, mat, c, r, d, n = 8) { R.with(() => { R.translate(c[0], c[1], c[2] - d); R.rotateX(90); prism(R, mat, FAR ? Math.min(n, 5) : n, r, 0, d, { top: mat, a0: 22.5 }); }); }
const lerp = (a, b, t) => a + (b - a) * t;
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const nrm = (v) => { const l = Math.hypot(...v) || 1; return v.map((x) => x / l); };
// a profile's radius at y (profile bottom to top: [[r, y], ...])
function rAt(Pf, y) {
  if (y <= Pf[0][1]) return Pf[0][0];
  for (let k = 0; k + 1 < Pf.length; k++) if (y <= Pf[k + 1][1]) return lerp(Pf[k][0], Pf[k + 1][0], (y - Pf[k][1]) / (Pf[k + 1][1] - Pf[k][1]));
  return Pf[Pf.length - 1][0];
}

// The torso as a surface to lay straps on: a lathed profile squashed front to back (sz), plus the chest's bulges
// (ellipsoids [x, y, z, rx, ry, rz]). zOf(x, y): the surface's depth; topY(x, z): over the shoulder
function bodySurf(Pf, sz, bulges = []) {
  const zOf = (x, y) => {
    const r = rAt(Pf, y);
    let z = r > Math.abs(x) ? sz * Math.sqrt(r * r - x * x) : 0;
    for (const b of bulges) {
      const q = 1 - ((x - b[0]) / b[3]) ** 2 - ((y - b[1]) / b[4]) ** 2;
      if (q > 0) z = Math.max(z, b[2] + b[5] * Math.sqrt(q));
    }
    return z;
  };
  const topY = (x, z) => {
    const want = Math.hypot(x, z / sz);
    let lo = 0.4, hi = Pf[Pf.length - 1][1];
    for (let i = 0; i < 30; i++) { const m = (lo + hi) / 2; if (rAt(Pf, m) > want) lo = m; else hi = m; }
    return lo;
  };
  return { zOf, topY };
}
// a flat strap laid on a surface: pts (surface points), nf(p) the outward normal there; width w, lifted h
function layStrap(R, mat, pts, nf, w = 0.024, h = 0.006) {
  const S = pts.map((p, k) => {
    const a = pts[Math.max(0, k - 1)], b = pts[Math.min(pts.length - 1, k + 1)];
    const t = nrm([b[0] - a[0], b[1] - a[1], b[2] - a[2]]), n = nf(p);
    const s = nrm(cross(n, t));
    const o = (e) => [p[0] + n[0] * h + s[0] * e, p[1] + n[1] * h + s[1] * e, p[2] + n[2] * h + s[2] * e];
    return { e: [o(-w / 2), o(w / 2)], n };
  });
  for (let k = 0; k + 1 < S.length; k++) {
    const A = S[k], B = S[k + 1];
    R.quad(mat, A.e[0], A.e[1], B.e[1], B.e[0], { n: [A.n, A.n, B.n, B.n] });
  }
}
// a torso harness laid on the body: over each shoulder to an O-ring on the breastbone, a band round the chest, a strap
// down to the belt; behind, two straps down to the band
function harness(R, mat, ring, surf, sz, Pf, { sx = 0.13, ringY = 0.29, bandY = [0.25, 0.285], beltY = -0.03, w = 0.024 } = {}) {
  const F = (x, y) => [x, y, surf.zOf(x, y)], B = (x, y) => [x, y, -surf.zOf(x, y)], T = (x, z) => [x, surf.topY(x, z), z];
  const nAny = (p) => {
    const e = 0.004, sg = p[2] >= 0 ? 1 : -1;
    if (p[1] > surf.topY(p[0], p[2]) - 0.025 && Math.abs(p[2]) < 0.09) return nrm([p[0], 0.9, p[2] / (sz * sz)]);
    const zx = (surf.zOf(p[0] + e, p[1]) - surf.zOf(p[0] - e, p[1])) / (2 * e), zy = (surf.zOf(p[0], p[1] + e) - surf.zOf(p[0], p[1] - e)) / (2 * e);
    return nrm([-zx * sg, -zy * sg, sg]);
  };
  const path = (pts, n = 2) => {
    const out = [];
    for (let k = 0; k + 1 < pts.length; k++) for (let i = 0; i < n; i++) {
      const t = i / n, x = lerp(pts[k][0], pts[k + 1][0], t), y = lerp(pts[k][1], pts[k + 1][1], t), z = lerp(pts[k][2], pts[k + 1][2], t);
      out.push(Math.abs(z) < 0.07 && y > surf.topY(x, z) - 0.03 ? T(x, z) : z >= 0 ? F(x, y) : B(x, y));
    }
    out.push(pts[pts.length - 1]);
    return out;
  };
  const yTop = surf.topY(sx, 0);
  for (const s of [-1, 1]) {
    layStrap(R, mat, path([T(s * sx, -0.06), T(s * sx, 0.0), T(s * sx, 0.06), F(s * (sx - 0.02), yTop - 0.06), F(s * 0.06, ringY + 0.1), F(s * 0.026, ringY + 0.022)]), nAny, w);
    layStrap(R, mat, path([T(s * sx, -0.06), B(s * (sx - 0.02), yTop - 0.06), B(s * 0.08, bandY[1])]), nAny, w);
  }
  R.with(() => { R.scale(1, 1, sz); lathe(R, mat, [[rAt(Pf, bandY[0]) + 0.007, bandY[0]], [rAt(Pf, bandY[1]) + 0.007, bandY[1]]], { segs: 10 }); });
  layStrap(R, mat, path([F(0, ringY - 0.03), F(0, beltY)], 2), nAny, w);
  oring(R, ring, [0, ringY, surf.zOf(0, ringY) + 0.01], 0.03, 0.008);
}

// the head's round shape (the helmet, the hood): centred at y 0.215; skullZ: its front surface at (x, y)
const SK = { y: 0.215, z: 0.01, rx: 0.118, ry: 0.148, rz: 0.126 };
function skull(R, mat, k = 1, segs = 9) { ball(R, mat, 0, SK.y, SK.z, SK.rx * k, SK.ry * k, SK.rz * k, segs, 3); }
function skullZ(x, y, k = 1) { const q = 1 - (x / (SK.rx * k)) ** 2 - ((y - SK.y) / (SK.ry * k)) ** 2; return SK.z + SK.rz * k * Math.sqrt(Math.max(0, q)); }
const skullN = (p) => nrm([p[0] / SK.rx ** 2, (p[1] - SK.y) / SK.ry ** 2, (p[2] - SK.z) / SK.rz ** 2]);
// the mask's neck: from inside the collar up into the skull, closed round the neck
function maskNeck(R, mat) { lathe(R, mat, [[0.07, -0.04], [0.067, 0.05], [0.078, 0.1]], { segs: 8 }); }

const TORSO_M = [[0.17, -0.07], [0.178, 0.06], [0.205, 0.2], [0.255, 0.34], [0.285, 0.44], [0.255, 0.515], [0.17, 0.57], [0.08, 0.6], [0.0, 0.608]];
const TORSO_F = [[0.155, -0.07], [0.145, 0.06], [0.148, 0.17], [0.19, 0.3], [0.215, 0.4], [0.22, 0.47], [0.17, 0.53], [0.09, 0.565], [0.0, 0.575]];
const PELVIS_M = [[0.0, -0.165], [0.12, -0.155], [0.163, -0.085], [0.175, 0.0], [0.17, 0.08]];
const PELVIS_F = [[0.0, -0.165], [0.13, -0.155], [0.188, -0.07], [0.176, 0.0], [0.155, 0.08]];
const SZ_M = 0.6, SZ_F = 0.64, SZ_P = 0.68;
const HEAD_K = 1.18;

export function buildGuest({ far = false } = {}) {
  FAR = far;
  const R = new Room(far ? 'guest_far' : 'guest', AMB);
  const up = R.mat('gup', { color: [104, 104, 104], tint: 'grad', group: 0, gloss: 0.42, glossExp: 6 });
  const lo = R.mat('glo', { color: [104, 104, 104], tint: 'grad', group: 1, gloss: 0.34, glossExp: 6 });
  const strapM = R.mat('gstrap', { color: [110, 110, 110], tint: 'grad', group: 2, gloss: 0.3, glossExp: 8 });
  const silver = R.mat('gsilver', { color: hex('#9aa0ac'), lum: 1.2, gloss: 0.35, glossExp: 8 });
  const boot = R.mat('gboot', { color: hex('#0c0b0e'), lum: 1.3, gloss: 0.5, glossExp: 8 });
  const latex = R.mat('glatex', { color: hex('#0e0d12'), lum: 1.2, gloss: 0.6, glossExp: 10 });
  const rubber = R.mat('grubber', { color: hex('#1a191e'), lum: 1.2, gloss: 0.35 });
  const lens = R.mat('glens', { color: hex('#2a4450'), lum: 1.25, gloss: 1.0 });
  const hole = R.mat('ghole', { color: hex('#050304') });
  const skinF = R.mat('gskinF', { color: hex('#c88a68'), lum: 1.1 });
  const red = R.mat('gred', { color: hex('#c01830'), lum: 1.2, gloss: 0.6 });
  const tongue = R.mat('gtongue', { color: hex('#e05a78'), lum: 1.15, gloss: 0.4 });
  const steel = R.mat('steel', { color: hex('#d8dce8'), lum: 1.45 });
  const gold = R.mat('gold', { color: hex('#e0b048'), lum: 1.25, gloss: 0.4, glossExp: 8 });
  const leather = R.mat('leather', { color: hex('#22141a') });
  const earM = R.mat('gear', { color: hex('#0e0d12'), lum: 1.2, gloss: 0.6, cull: false });
  const lips = R.mat('flips', { color: hex('#d01030'), lum: 1.2, gloss: 0.8 });
  const eyeW = R.mat('feyeW', { color: hex('#f0ece6'), lum: 1.1 });
  const iris = R.mat('feye', { color: hex('#2a1608') });
  const cloak = R.mat('hcloak', { color: hex('#8a0e1a'), cull: false, gloss: 0.15 });
  const cloakIn = R.mat('hcloakIn', { color: hex('#3a0610') });
  const horse = R.mat('hhorse', { color: hex('#9a5a2c'), lum: 1.1, gloss: 0.3 });
  const blaze = R.mat('hblaze', { color: hex('#eee6d8'), lum: 1.05, gloss: 0.2 });
  const muzzle = R.mat('hmuzzle', { color: hex('#241c1e'), lum: 1.1, gloss: 0.3 });
  const mouth = R.mat('hmouth', { color: hex('#2a080c') });
  const teeth = R.mat('hteeth', { color: hex('#f2ecd8'), lum: 1.1 });
  const eyeP = R.mat('heyeP', { color: hex('#120a06'), gloss: 1.0 });
  const mane = R.mat('hmane', { color: hex('#5a3012'), cull: false });
  const hearM = R.mat('hear', { color: hex('#9a5a2c'), lum: 1.1, cull: false });
  const edge = R.mat('hedge', { color: [255, 90, 70], emit: 1.0, ao: false });

  // ---- the hips: his, hers (the same radius at the belt), the belt and its buckle
  R.part('pelvis_m');
  R.with(() => { R.scale(1, 1, SZ_P); lathe(R, lo, PELVIS_M, { segs: 8 }); });
  R.part('pelvis_f');
  R.with(() => { R.scale(1, 1, SZ_P); lathe(R, lo, PELVIS_F, { segs: 8 }); });
  R.part('belt');
  R.with(() => { R.scale(1, 1, SZ_P); lathe(R, strapM, [[0.184, -0.005], [0.184, 0.05]], { segs: 8 }); });
  R.with(() => { R.translate(0, 0.022, SZ_P * 0.184 + 0.002); R.rotateX(90); prism(R, silver, 6, 0.036, -0.006, 0.008, { top: silver, a0: 0 }); });

  // ---- his chest (v-taper): the pecs soft bulges on it; the harness laid over them
  R.part('torso_m');
  const PECS = [-1, 1].map((s) => [s * 0.105, 0.375, SZ_M * Math.sqrt(0.28 ** 2 - 0.105 ** 2) - 0.022, 0.11, 0.09, 0.028]);
  R.with(() => { R.scale(1, 1, SZ_M); lathe(R, up, TORSO_M, { segs: 10 }); });
  for (const b of PECS) ball(R, up, b[0], b[1], b[2], b[3], b[4], b[5], 6, 2);
  R.part('harness_m');
  harness(R, strapM, silver, bodySurf(TORSO_M, SZ_M, PECS), SZ_M, TORSO_M);
  // ---- hers: a narrow waist, the bust (covered: the suit to the neck), the harness
  R.part('torso_f');
  const BUST = [-1, 1].map((s) => [s * 0.072, 0.33, SZ_F * Math.sqrt(rAt(TORSO_F, 0.33) ** 2 - 0.072 ** 2) - 0.02, 0.075, 0.065, 0.05]);
  R.with(() => { R.scale(1, 1, SZ_F); lathe(R, up, TORSO_F, { segs: 10 }); });
  for (const b of BUST) ball(R, up, b[0], b[1], b[2], b[3], b[4], b[5], 6, 2);
  for (const s of [-1, 1]) ball(R, up, s * 0.2, 0.475, 0, 0.068, 0.058, 0.068, 6, 2);   // (the shoulders out to the arms)
  R.part('harness_f');
  harness(R, strapM, silver, bodySurf(TORSO_F, SZ_F, BUST), SZ_F, TORSO_F, { sx: 0.11, ringY: 0.235, bandY: [0.2, 0.232], w: 0.02 });
  // ---- the host's cape from the shoulders to the floor, its high collar; gold epaulettes
  R.part('cape');
  lathe(R, cloak, [[0.3, 0.55], [0.39, 0.2], [0.5, -0.88]], { a0: 185, a1: 355, segs: 5 });
  lathe(R, cloakIn, [[0.29, 0.55], [0.38, 0.2], [0.49, -0.87]], { a0: 185, a1: 355, segs: 5, inward: true });
  lathe(R, cloak, [[0.14, 0.52], [0.2, 0.74], [0.26, 0.92]], { a0: 160, a1: 380, segs: 8 });
  lathe(R, gold, [[0.262, 0.92], [0.27, 0.94]], { a0: 160, a1: 380, segs: 8 });
  for (const s of [-1, 1]) {
    ball(R, gold, s * 0.24, 0.5, 0, 0.11, 0.045, 0.1, 7, 2);
    for (let k = 0; k < 4; k++) beam(R, gold, [s * 0.33, 0.49, -0.06 + k * 0.04], [s * 0.345, 0.42, -0.06 + k * 0.04], 0.008);
  }

  // ---- the neck (into the chest; a mask's neck closes over it)
  R.part('neck');
  lathe(R, up, [[0.064, -0.08], [0.06, 0.06], [0.066, 0.13]], { segs: 8 });

  // ---- the heads (a little big: the SM64 look)
  R.with(() => { R.scale(HEAD_K);
  // a faceless helmet: a smooth glossy egg, a visor bulge, a collar
  R.part('hd_helm');
  ball(R, latex, 0, SK.y + 0.008, SK.z - 0.004, SK.rx * 1.04, SK.ry * 1.06, SK.rz * 1.05, 11, 3);
  ball(R, latex, 0, 0.17, 0.05, 0.1, 0.09, 0.09, 8, 2);
  maskNeck(R, latex);
  // a gas mask: a rubber face, two round lenses in silver rims, the round filter under the chin, a strap behind
  R.part('hd_gas');
  skull(R, latex);
  ball(R, rubber, 0, 0.175, 0.06, 0.105, 0.115, 0.08, 9, 2);
  for (const s of [-1, 1]) {
    const x = s * 0.05, y = 0.238, z = Math.max(skullZ(x, y), 0.06 + 0.08 * Math.sqrt(Math.max(0, 1 - (x / 0.105) ** 2 - ((y - 0.175) / 0.115) ** 2)));
    disc(R, silver, [x, y, z + 0.012], 0.04, 0.02);
    disc(R, lens, [x, y, z + 0.016], 0.031, 0.006);
  }
  R.with(() => {
    R.translate(0, 0.1, 0.12); R.rotateX(58);
    prism(R, rubber, 8, 0.036, -0.02, 0.03, { r1: 0.046, smooth: true });
    prism(R, silver, 8, 0.05, 0.03, 0.075, { r1: 0.05, top: rubber, smooth: true });
    if (!FAR) for (let k = 0; k < 6; k++) { const a = (k / 6) * Math.PI * 2; box(R, hole, Math.cos(a) * 0.028 - 0.005, 0.0751, Math.sin(a) * 0.028 - 0.005, Math.cos(a) * 0.028 + 0.005, 0.077, Math.sin(a) * 0.028 + 0.005, { skip: { bottom: true } }); }
  });
  for (const s of [-1, 1]) {
    const on = (x, y, back) => { const z = skullZ(x, y) - SK.z; return [x, y, SK.z + (back ? -z : z)]; };
    layStrap(R, rubber, [on(s * 0.112, 0.21), on(s * 0.116, 0.24, true), on(s * 0.07, 0.29, true), on(s * 0.0001, 0.3, true)], skullN, 0.022, 0.006);
    box(R, silver, s * 0.118 - 0.008, 0.2, 0.03, s * 0.118 + 0.008, 0.225, 0.06);
  }
  maskNeck(R, latex);
  // a studded hood: glossy, silver eyelets round the eyes, a zip for a mouth, a row of studs over the crown
  R.part('hd_hood');
  skull(R, latex, 1.02);
  for (const s of [-1, 1]) {
    const x = s * 0.048, y = 0.236, z = skullZ(x, y, 1.02);
    disc(R, silver, [x, y, z + 0.008], 0.032, 0.016);
    disc(R, skinF, [x, y, z + 0.011], 0.024, 0.006);
    disc(R, hole, [x, y, z + 0.0125], 0.009, 0.004, 6);
  }
  { const z = skullZ(0, 0.135, 1.02); box(R, silver, -0.045, 0.128, z - 0.01, 0.045, 0.142, z + 0.006); box(R, hole, -0.04, 0.133, z + 0.006, 0.04, 0.137, z + 0.008, { skip: { bottom: true } }); }
  if (!FAR) for (let k = 0; k < 6; k++) { const a = ((40 - k * 28) * Math.PI) / 180; ball(R, silver, 0, SK.y + SK.ry * 1.02 * Math.cos(a), SK.z + SK.rz * 1.02 * Math.sin(a), 0.016, 0.016, 0.016, 4, 1); }
  maskNeck(R, latex);
  // a wrestler's mask: black, silver flames round the eyes, a red crest over the crown, the mouth open
  R.part('hd_lucha');
  skull(R, latex);
  for (const s of [-1, 1]) {
    const on = (x, y, d = 0.003) => [x, y, skullZ(x, y) + d];
    const c = on(s * 0.048, 0.232, 0.004), rim = [[0.012, 0.215], [0.03, 0.27], [0.06, 0.3], [0.1, 0.33], [0.1, 0.275], [0.115, 0.24], [0.1, 0.2], [0.07, 0.18], [0.035, 0.19]];
    for (let k = 0; k < rim.length; k++) { const a = on(s * rim[k][0], rim[k][1]), b = on(s * rim[(k + 1) % rim.length][0], rim[(k + 1) % rim.length][1]); R.tri(silver, { p: c, n: skullN(c) }, { p: a, n: skullN(a) }, { p: b, n: skullN(b) }); }
    disc(R, skinF, on(s * 0.048, 0.232, 0.008), 0.022, 0.006);
    disc(R, hole, on(s * 0.048, 0.232, 0.0095), 0.008, 0.004, 6);
  }
  { const crest = []; for (let k = 0; k <= 8; k++) { const a = ((40 - k * 18.75) * Math.PI) / 180; crest.push([0, SK.y + SK.ry * Math.cos(a), SK.z + SK.rz * Math.sin(a)]); } layStrap(R, red, crest, skullN, 0.05, 0.006); }
  { const z = skullZ(0, 0.13); disc(R, skinF, [0, 0.13, z + 0.006], 0.036, 0.012); disc(R, red, [0, 0.13, z + 0.009], 0.026, 0.004); disc(R, hole, [0, 0.13, z + 0.011], 0.016, 0.004); }
  maskNeck(R, latex);
  // a dog-snout mask: a black snout, a glossy nose, a tongue out, pointed ears, round eye grilles, a strap behind
  R.part('hd_dog');
  skull(R, latex);
  ball(R, latex, 0, 0.165, 0.14, 0.074, 0.064, 0.115, 8, 2);
  ball(R, rubber, 0, 0.19, 0.25, 0.036, 0.027, 0.024, 6, 2);
  box(R, hole, -0.045, 0.13, 0.17, 0.045, 0.138, 0.246);
  R.with(() => { R.translate(0, 0.128, 0.215); R.rotateX(-20); box(R, tongue, -0.022, -0.07, -0.012, 0.022, 0.0, 0.006); ball(R, tongue, 0, -0.07, -0.003, 0.022, 0.014, 0.009, 6, 1); });
  for (const s of [-1, 1]) {
    const x = s * 0.054, y = 0.248, z = skullZ(x, y);
    disc(R, silver, [x, y, z + 0.008], 0.03, 0.016);
    disc(R, hole, [x, y, z + 0.011], 0.023, 0.006);
    box(R, silver, x - 0.022, y - 0.002, z + 0.009, x + 0.022, y + 0.002, z + 0.013);
    R.tri(earM, { p: [s * 0.045, 0.335, 0.02] }, { p: [s * 0.115, 0.3, -0.03] }, { p: [s * 0.13, 0.47, -0.035] }, { flip: s < 0 });
  }
  { const pts = []; for (let k = 0; k <= 8; k++) { const a = -0.62 * Math.PI + (k / 8) * 1.24 * Math.PI; pts.push([SK.rx * Math.sin(a), 0.2, SK.z - SK.rz * Math.cos(a)]); } layStrap(R, rubber, pts, skullN, 0.024, 0.006); }
  maskNeck(R, latex);
  // the lady: a glossy cat hood, the eyes and red lips showing, a ponytail through a silver band
  R.part('hd_lady');
  ball(R, latex, 0, 0.212, 0.008, 0.108, 0.138, 0.118, 9, 3);
  const fz = (x, y) => 0.008 + 0.118 * Math.sqrt(Math.max(0, 1 - (x / 0.108) ** 2 - ((y - 0.212) / 0.138) ** 2));
  for (const s of [-1, 1]) {
    const x = s * 0.042, y = 0.228;
    R.with(() => { R.translate(x, y, fz(x, y) - 0.008); R.scale(1.3, 0.75, 1); R.rotateX(90); prism(R, skinF, 8, 0.028, 0, 0.012, { top: skinF }); });
    disc(R, eyeW, [x, y, fz(x, y) + 0.0055], 0.017, 0.004);
    disc(R, iris, [x, y, fz(x, y) + 0.007], 0.01, 0.004, 6);
    R.tri(earM, { p: [s * 0.035, 0.335, 0.02] }, { p: [s * 0.1, 0.3, -0.005] }, { p: [s * 0.095, 0.42, 0.0] }, { flip: s < 0 });
  }
  R.with(() => { R.translate(0, 0.128, fz(0, 0.128) - 0.006); R.scale(1.6, 0.7, 1); R.rotateX(90); prism(R, lips, 8, 0.018, 0, 0.012, { top: lips }); });
  R.with(() => { R.translate(0, 0.33, -0.065); R.rotateX(-35); prism(R, silver, 8, 0.026, 0, 0.03, { top: silver, smooth: true }); });
  const tail = [[0, 0.36, -0.085, 0.026], [0, 0.38, -0.14, 0.03], [0, 0.33, -0.19, 0.03], [0, 0.22, -0.21, 0.026], [0, 0.08, -0.2, 0.018], [0, -0.04, -0.18, 0.004]];
  for (let k = 0; k + 1 < tail.length; k++) beam(R, latex, tail[k].slice(0, 3), tail[k + 1].slice(0, 3), tail[k][3], tail[k + 1][3], { up: [1, 0, 0] });
  lathe(R, latex, [[0.062, -0.04], [0.058, 0.05], [0.07, 0.1]], { segs: 8 });
  // the host's horse head: the mask's neck down into the collar, the crown, the long face down and forward to a dark
  // muzzle, the mouth open on its teeth, wide eyes, tall ears, a white blaze, a mane
  R.part('hd_horse');
  lathe(R, horse, [[0.13, -0.08], [0.128, 0.06], [0.12, 0.16], [0.1, 0.22]], { segs: 8 });
  ball(R, horse, 0, 0.3, -0.03, 0.13, 0.15, 0.15, 9, 2);
  ball(R, horse, 0, 0.25, 0.13, 0.097, 0.112, 0.16, 9, 2);
  ball(R, horse, 0, 0.18, 0.3, 0.082, 0.088, 0.115, 9, 2);
  ball(R, muzzle, 0, 0.135, 0.405, 0.08, 0.068, 0.07, 8, 2);
  ball(R, blaze, 0, 0.305, 0.165, 0.042, 0.06, 0.15, 6, 2);
  ball(R, blaze, 0, 0.24, 0.31, 0.034, 0.052, 0.1, 6, 2);
  for (const s of [-1, 1]) R.with(() => { R.translate(s * 0.036, 0.155, 0.462); R.scale(1, 1.4, 1); R.rotateX(70); prism(R, mouth, 6, 0.015, 0, 0.012, { top: mouth }); });
  ball(R, muzzle, 0, 0.04, 0.335, 0.066, 0.032, 0.082, 7, 2);
  box(R, mouth, -0.052, 0.045, 0.265, 0.052, 0.105, 0.4);
  box(R, teeth, -0.047, 0.078, 0.378, 0.047, 0.1, 0.408);
  box(R, teeth, -0.042, 0.052, 0.372, 0.042, 0.066, 0.402);
  for (const s of [-1, 1]) {
    ball(R, blaze, s * 0.108, 0.322, 0.085, 0.034, 0.038, 0.038, 7, 2);
    ball(R, eyeP, s * 0.126, 0.322, 0.1, 0.018, 0.022, 0.022, 5, 1);
    ball(R, horse, s * 0.1, 0.35, 0.08, 0.04, 0.018, 0.042, 5, 1);
    R.tri(hearM, { p: [s * 0.035, 0.42, -0.03] }, { p: [s * 0.115, 0.4, -0.08] }, { p: [s * 0.09, 0.61, -0.08] }, { flip: s < 0 });
    R.tri(muzzle, { p: [s * 0.058, 0.425, -0.038] }, { p: [s * 0.098, 0.418, -0.064] }, { p: [s * 0.086, 0.57, -0.074] }, { flip: s < 0 });
  }
  for (let k = 0; k < 7; k++) {
    const t = k / 6, y = 0.45 - t * 0.42, z = 0.0 - t * 0.17 - Math.sin(t * Math.PI) * 0.05;
    R.tri(mane, { p: [-0.035, y, z + 0.02] }, { p: [0.035, y, z + 0.02] }, { p: [(k % 2 ? 0.05 : -0.05), y + 0.08, z - 0.09] });
    R.tri(mane, { p: [0.0, y + 0.02, z + 0.03] }, { p: [0.0, y - 0.07, z - 0.02] }, { p: [(k % 2 ? -0.07 : 0.07), y - 0.02, z - 0.11] });
  }

  });

  // ---- the limbs (the left ones; the right draw the same lists): his and hers; bands, cuffs; legs, boots, heels
  const inner = -1;    // (toward the body from the left arm, at +x)
  const arm = (sfx, ua, fa, deltoid, bandY) => {
    R.part(`uarm_l_${sfx}`);
    ball(R, up, 0, -0.02, 0, deltoid, deltoid * 1.05, deltoid * 0.95, 7, 2);
    seg(R, up, 0.0, -0.31, ua[0], ua[1]);
    capDown(R, up, -0.31, ua[1]);
    R.part(`uband_l_${sfx}`);
    band(R, strapM, bandY[0], bandY[1], lerp(ua[0], ua[1], -(bandY[0] + bandY[1]) / 2 / 0.31) + 0.006);
    R.part(`farm_l_${sfx}`);
    seg(R, up, 0.03, -0.255, fa[0], fa[1]);
    ball(R, up, 0, -0.305, 0.012, fa[1] * 1.25, 0.072, fa[1] * 1.3, 6, 2);
    ball(R, up, inner * fa[1] * 0.7, -0.275, 0.05, 0.022, 0.034, 0.024, 5, 1);
  };
  arm('m', [0.078, 0.064], [0.066, 0.052], 0.09, [-0.15, -0.19]);
  arm('f', [0.058, 0.048], [0.05, 0.04], 0.068, [-0.12, -0.15]);
  R.part('cuff_l');
  band(R, strapM, -0.16, -0.225, lerp(0.066, 0.052, 0.19 / 0.285) + 0.006);
  box(R, silver, -0.016, -0.205, 0.05, 0.016, -0.18, 0.062);
  R.part('thighp_l');
  seg(R, lo, 0.06, -0.44, 0.1, 0.072);
  capDown(R, lo, -0.44, 0.072);
  R.part('tband_l');
  band(R, strapM, -0.13, -0.17, lerp(0.1, 0.072, 0.15 / 0.5) + 0.006);
  box(R, silver, -0.016, -0.165, 0.092, 0.016, -0.135, 0.104);
  R.part('shinp_l');
  seg(R, lo, 0.03, -0.25, 0.072, 0.064);
  R.part('boot_l_m');
  seg(R, boot, -0.21, -0.44, 0.08, 0.07);
  ball(R, boot, 0, -0.45, 0.045, 0.072, 0.05, 0.13, 6, 2);
  box(R, boot, -0.07, -0.5, -0.08, 0.07, -0.47, 0.17);
  R.part('boot_l_f');
  seg(R, boot, -0.21, -0.43, 0.076, 0.056);
  ball(R, boot, 0, -0.455, 0.05, 0.048, 0.034, 0.09, 6, 1);
  box(R, boot, -0.014, -0.5, -0.045, 0.014, -0.44, -0.015);

  R.part('blade'); sabre(R, steel, gold);
  R.part('edge'); beam(R, edge, [0, -0.012, 0.1], [0, 0.24 * 0.92 * 0.9 - 0.012, 0.06 + 0.97 * 0.92 * 0.92], 0.004);
  R.part('sheath'); sheathed(R, leather, gold);
  if (FAR) {
    // (the far version has no straps, bands and buckles: those are drawn near only, `near` in GUEST_RIG)
    const nearOnly = (p) => /^(harness|belt|uband|cuff|tband)/.test(p || '');
    R.tris = R.tris.filter((t) => !nearOnly(t.part));
    R.parts = R.parts.filter((p) => !nearOnly(p));
  }
  FAR = false;
  return R;
}

// ---------------------------------------------------------------------------------------- the blade in the floor
// A katana (the weapon Mario fights with, e64_weapons.c) driven into the dance floor's middle, the hilt up: a
// black-wrapped grip with gold diamonds, a round gold guard, the steel with a cold blue edge. The object's origin is
// the floor; the blade goes 0.35 m into the panel.
export function buildSword() {
  const R = new Room('sword', { neutral: true, ambTop: [0.7, 0.66, 0.8], ambBottom: [0.3, 0.24, 0.36] });
  const steel = R.mat('ssteel', { color: hex('#dfe4f0'), lum: 1.5 });
  const edge = R.mat('sedge', { color: [150, 220, 255], emit: 1.0, ao: false });
  const wrap = R.mat('swrap', { color: hex('#141018') });
  const gold = R.mat('sgold', { color: hex('#e8b848'), lum: 1.35 });
  const top = 0.62;            // the guard's height over the floor
  // the blade (a slight curve: two beams), its edge
  beam(R, steel, [0, -0.35, 0.0], [0, top * 0.5, 0.012], 0.024, 0.026);
  beam(R, steel, [0, top * 0.5, 0.012], [0, top, 0.0], 0.026, 0.028);
  beam(R, edge, [0, -0.3, 0.03], [0, top - 0.02, 0.028], 0.004);
  // the guard, the collar, the grip with its diamonds, the pommel cap
  R.with(() => { R.translate(0, top, 0); prism(R, gold, 8, 0.07, 0, 0.018, { top: gold, bottom: gold }); });
  prism(R, gold, 6, 0.024, top + 0.018, top + 0.05, { top: gold });
  prism(R, wrap, 6, 0.022, top + 0.05, top + 0.29, { r1: 0.02, top: wrap });
  for (let k = 0; k < 4; k++) {
    const y = top + 0.08 + k * 0.055;
    for (const s of [-1, 1]) R.tri(gold, { p: [s * 0.0235, y, -0.01] }, { p: [s * 0.0235, y + 0.022, 0] }, { p: [s * 0.0235, y, 0.01] });
  }
  R.with(() => { R.translate(0, top + 0.29, 0); prism(R, gold, 6, 0.026, 0, 0.022, { top: gold }); });
  void dome; void lump;
  return R;
}

// ---------------------------------------------------------------------------------------- the panel, whole
// The dance floor's middle cell before the fight: the dance floor's own tile (its glowing seams), no crack. The
// cracked panel (props.mjs buildPanel) takes its place once the host has fallen (e64t_party.c).
import { Canvas, noise2 } from '../../../tools/landmarks/lib/tex.mjs';
export function buildPanelWhole() {
  const R = new Room('panelw', { neutral: true, ambTop: [0.8, 0.8, 0.8], ambBottom: [0.4, 0.4, 0.4] });
  R.tex('pwhole', () => {
    const c = new Canvas(32, 32, hex('#2a1048')), N = noise2(4);
    c.map((x, y, p) => p.map((v) => Math.min(255, Math.round(v * (0.9 + 0.2 * N(x / 4, y / 4))))));
    for (const k of [0, 16]) { c.rect(k, 0, 1, 32, hex('#8a50e0')); c.rect(0, k, 32, 1, hex('#8a50e0')); }
    c.fmt = 'ci8'; return c;
  });
  const top = R.mat('pwtop', { tex: 'pwhole', texM: [1.6, 1.6], emit: 0.85, dyn: 'floor', dynInit: [217, 217, 217, 255], ao: false });
  const side = R.mat('pwside', { color: hex('#3a0a36') });
  R.quad(top, [-0.8, 0.0, 0.8], [0.8, 0.0, 0.8], [0.8, 0.0, -0.8], [-0.8, 0.0, -0.8], { uv: [[0, 1.6], [1.6, 1.6], [1.6, 0], [0, 0]] });
  box(R, side, -0.8, -0.12, -0.8, 0.8, -0.001, 0.8, { skip: { top: true } });
  R.colBox(-0.8, -0.12, -0.8, 0.8, 0.0, 0.8, { topKind: 'floor' });
  return R;
}
