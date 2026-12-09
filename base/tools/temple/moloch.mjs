// Moloch, the pit's boss (actors.mjs MOLOCH_RIG: the joints): a bronze bull-headed idol, ~7 m standing (~9 m to the
// horns' tips), drawn at 1.35x. Modelled for the fight's camera and the awakening's close shots: one smooth skin per
// part (the torso a swept body with a broad chest, not a barrel with lumps stuck on), the shoulder's pauldron on
// the upper arm (it turns with the arm, so a raised arm never opens a gap at the shoulder), every joint's two sides
// overlapping through the poses' extremes (seated, the slam's raise, kneeling, the stride, the charge), a broad bull's
// head with a heavy scowling brow, slanted burning eyes, flared glowing nostrils and horns rooted deep in the skull.
// Cast bronze painted into the vertices (no texture): a dark warm base, polished highlights on top, the lava's red
// bounce underneath, verdigris only deep in the creases. The furnace in its belly (the weak point, dyn 'furnace') glows
// through a grate; the maw, nostrils and eyes glow (dyn 'maw'). Content: a fantasy demon idol, nothing more.
import { Room, norm } from './kit.mjs';
import { makeVoxels, aoAt } from '../../../tools/landmarks/lib/ao.mjs';
import { hex, mix } from '../../../tools/landmarks/lib/tex.mjs';
import { box, lathe, dome, beam } from '../../../tools/landmarks/lib/shapes.mjs';

const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

export function buildMoloch() {
  const R = new Room('moloch', { neutral: true, ambTop: [0.66, 0.54, 0.44], ambBottom: [0.5, 0.24, 0.14], aoDist: 0.6, aoMin: 0.55 });
  const bronze = R.mat('bronze', { color: hex('#a8703a'), lum: 1.12 });
  const bronzeD = R.mat('bronzeD', { color: hex('#a8703a'), lum: 0.8 });
  const hornM = R.mat('horn', { color: [255, 255, 255], lum: 1.05 });
  const gold = R.mat('mgold', { color: hex('#e0a63c'), lum: 1.15 });
  const hoof = R.mat('hoof', { color: hex('#3a261a'), lum: 1.1 });
  const fire = R.mat('fire', { color: [255, 255, 255], emit: true, dyn: 'furnace', dynInit: [255, 150, 40, 255], ao: false });
  const grate = R.mat('grate', { color: hex('#1a100a') });
  const glow = R.mat('mouth', { color: [255, 255, 255], emit: true, dyn: 'maw', dynInit: [255, 90, 20, 255], cull: false, ao: false });
  const tooth = R.mat('tooth', { color: hex('#e6dcc0'), lum: 1.1 });
  const cloth = R.mat('mcloth', { color: hex('#6a1410'), cull: false });
  const plate = R.mat('mplate', { color: hex('#a8703a'), lum: 0.95, cull: false });

  // ---- shape helpers -------------------------------------------------------------------------------------------
  // a skin through rings of n points each (k along, i around): smooth normals averaged over the faces round each
  // vertex, pointing away from the ring's centre; optional fan caps at the first / last ring
  const skin = (mat, rings, { cap0 = false, cap1 = false, c = null } = {}) => {
    const K = rings.length, n = rings[0].length;
    const ctr = rings.map((r) => r.reduce((a, p) => add(a, p), [0, 0, 0]).map((x) => x / n));
    const N = rings.map((r) => r.map(() => [0, 0, 0]));
    for (let k = 0; k + 1 < K; k++) for (let i = 0; i < n; i++) {
      const a = rings[k][i], b = rings[k][(i + 1) % n], d = rings[k + 1][i];
      let f = cross(sub(b, a), sub(d, a));
      if (dot(f, sub(a, ctr[k])) < 0) f = f.map((x) => -x);
      for (const [kk, ii] of [[k, i], [k, (i + 1) % n], [k + 1, i], [k + 1, (i + 1) % n]]) N[kk][ii] = add(N[kk][ii], f);
    }
    const V = (k, i) => ({ p: rings[k][i], n: norm(N[k][i]), c: c ? c(k, i) : null });
    for (let k = 0; k + 1 < K; k++) for (let i = 0; i < n; i++) {
      const A = V(k, i), B = V(k, (i + 1) % n), C = V(k + 1, (i + 1) % n), D = V(k + 1, i);
      R.tri(mat, A, B, C); R.tri(mat, A, C, D);
    }
    for (const [on, k, o] of [[cap0, 0, 1], [cap1, K - 1, K - 2]]) {
      if (!on) continue;
      const ax = norm(sub(ctr[k], ctr[o]));
      const tip = { p: add(ctr[k], ax.map((x) => x * 0.0)), n: ax };
      for (let i = 0; i < n; i++) R.tri(mat, tip, { p: rings[k][i], n: norm(add(N[k][i], ax)) }, { p: rings[k][(i + 1) % n], n: norm(add(N[k][(i + 1) % n], ax)) });
    }
  };
  // a horizontal ring at height y about (x0, z0): half-width rx, depth zf in front (+z) and zb behind; sq > 2 squares
  // it off (a chest, not a barrel)
  const hring = (y, rx, zf, zb, n, { x0 = 0, z0 = 0, sq = 2.0 } = {}) => Array.from({ length: n }, (_, i) => {
    const t = (i / n) * Math.PI * 2, s = Math.sin(t), c = Math.cos(t), e = 2 / sq;
    return [x0 + rx * Math.sign(s) * Math.abs(s) ** e, y, z0 + (c > 0 ? zf : zb) * Math.sign(c) * Math.abs(c) ** e];
  });
  // a ring across a direction d at p: s across (x-ish), u up-ish; radii a (across) and b (up)
  const frame = (d, up = [0, 1, 0]) => {
    const h = Math.abs(dot(d, up)) > 0.92 ? [0, 0, 1] : up;
    const s = norm(cross(d, h)), u = norm(cross(s, d));
    return { s, u };
  };
  const tube = (mat, pts, ra, rb, { n = 8, cap0 = false, cap1 = true, c = null, up = [0, 1, 0] } = {}) => {
    const K = pts.length;
    // (frames carried along the path: a fixed up vector flipped the ring where the path turned near it -- a pinch
    // in the horn)
    let prev = null;
    const rings = pts.map((p, k) => {
      const q = pts[Math.min(K - 1, k + 1)], o = pts[Math.max(0, k - 1)];
      const d = norm(sub(q, o));
      let s, u;
      if (!prev) ({ s, u } = frame(d, up));
      else { s = norm(sub(prev, d.map((x) => x * dot(prev, d)))); u = norm(cross(s, d)); }
      prev = s;
      const a = Array.isArray(ra) ? ra[k] : ra, b = Array.isArray(rb) ? rb[k] : rb;
      return Array.from({ length: n }, (_, i) => {
        const t = (i / n) * Math.PI * 2;
        return [0, 1, 2].map((j) => p[j] + s[j] * Math.cos(t) * a + u[j] * Math.sin(t) * b);
      });
    });
    skin(mat, rings, { cap0, cap1, c: c ? (k) => c(k) : null });
  };
  // an ellipsoid at (x, y, z), radii rx ry rz: latitude rings with the exact normals (two mirrored domes met at the
  // equator with their normals tilted apart: a hard light / dark line round every lump)
  const lump = (mat, x, y, z, rx, ry, rz, { segs = 10, lat = 6 } = {}) => {
    const P = (i, k) => {
      const a = (i / segs) * Math.PI * 2, b = -Math.PI / 2 + (k / lat) * Math.PI;
      const u = [Math.cos(b) * Math.sin(a), Math.sin(b), Math.cos(b) * Math.cos(a)];
      return { p: [x + rx * u[0], y + ry * u[1], z + rz * u[2]], n: norm([u[0] / rx, u[1] / ry, u[2] / rz]) };
    };
    for (let k = 0; k < lat; k++) for (let i = 0; i < segs; i++) {
      const A = P(i, k), B = P(i + 1, k), C = P(i + 1, k + 1), D = P(i, k + 1);
      if (k > 0) R.tri(mat, A, B, C);
      if (k < lat - 1) R.tri(mat, A, C, D);
    }
  };
  // a lathed band (lathe()'s normals face out only for a profile running up: sorted here, an upside-down profile
  // turned every gold band inside out -- only its far inside showed, as slivers past the skin)
  const band = (mat, prof, o) => lathe(R, mat, [...prof].sort((a, b) => a[1] - b[1]), o);
  const spline = (P, m = 2) => {
    const out = [];
    for (let i = 0; i + 1 < P.length; i++) {
      const p0 = P[Math.max(0, i - 1)], p1 = P[i], p2 = P[i + 1], p3 = P[Math.min(P.length - 1, i + 2)];
      for (let k = 0; k < m; k++) {
        const t = k / m, t2 = t * t, t3 = t2 * t;
        out.push([0, 1, 2].map((j) => 0.5 * (2 * p1[j] + (-p0[j] + p2[j]) * t + (2 * p0[j] - 5 * p1[j] + 4 * p2[j] - p3[j]) * t2 + (-p0[j] + 3 * p1[j] - 3 * p2[j] + p3[j]) * t3)));
      }
    }
    out.push(P[P.length - 1]);
    return out;
  };

  // ---- the hips (J_ROOT at 3.0 m): a heavy pelvis, a gold belt, a skirt of bronze plates round the back and sides
  // (open in front: the seated thighs pass there), the red loincloth in front
  R.part('m_pelvis');
  // (its top narrows inside the torso's waist: the belt covers the junction in every bend)
  skin(bronze, [hring(-0.62, 0.62, 0.42, 0.5, 12), hring(-0.4, 0.92, 0.6, 0.62, 12, { sq: 2.3 }), hring(-0.05, 0.98, 0.68, 0.64, 12, { sq: 2.0 }),
    hring(0.25, 0.84, 0.58, 0.54, 12, { sq: 2.2 }), hring(0.42, 0.74, 0.52, 0.48, 12, { sq: 2.1 })], { cap0: true });
  R.with(() => { R.scale(1, 1, 0.8); band(gold, [[1.06, 0.32], [1.12, 0.08], [1.06, -0.18]], { segs: 12 }); });
  for (let k = 0; k < 7; k++) {
    // (plates from the hips' sides round the back: angle 0 is the front)
    const a = ((105 + (k * 150) / 6) * Math.PI) / 180, w = 0.21;
    const P = (da, y, r) => [Math.sin(a + da) * r, y, Math.cos(a + da) * r * 0.74];
    R.quad(plate, P(-w, -0.08, 1.05), P(w, -0.08, 1.05), P(w * 0.9, -0.95, 1.2), P(-w * 0.9, -0.95, 1.2), { flip: true });
    R.quad(plate, P(-w, -0.08, 1.05), P(w, -0.08, 1.05), P(w * 0.9, -0.95, 1.2), P(-w * 0.9, -0.95, 1.2));
  }
  R.quad(cloth, [-0.34, 0.0, 0.78], [0.34, 0.0, 0.78], [0.28, -0.95, 0.86], [-0.28, -0.95, 0.86]);

  // ---- the torso (J_TORSO): one swept body -- the waist, the furnace belly (flat in front: the furnace sits proud of
  // it), the broad chest, the shoulders' tops (the deltoids are the arms'), the bull's hump up to the neck
  R.part('m_torso');
  const T = [
    hring(-0.12, 0.9, 0.66, 0.6, 14, { sq: 2.2 }),
    hring(0.3, 0.98, 0.78, 0.64, 14, { sq: 2.4 }),
    hring(0.85, 1.08, 0.82, 0.7, 14, { sq: 2.5 }),
    hring(1.35, 1.26, 0.92, 0.78, 14, { sq: 2.6 }),
    hring(1.78, 1.36, 0.92, 0.84, 14, { sq: 2.6 }),
    hring(2.12, 1.22, 0.76, 0.88, 14, { sq: 2.4 }),
    hring(2.38, 0.86, 0.6, 0.82, 14, { sq: 2.2, z0: -0.04 }),
    hring(2.55, 0.5, 0.42, 0.56, 14, { z0: -0.02 }),
  ];
  skin(bronze, T, { cap1: true });
  for (const s of [-1, 1]) {
    lump(bronze, s * 0.56, 1.62, 0.7, 0.6, 0.42, 0.26, { segs: 8, lat: 4 });         // the pectorals: low plates
  }
  lump(bronze, 0, 2.18, -0.42, 0.95, 0.5, 0.52, { segs: 8, lat: 5 });              // the bull's hump
  // the furnace: a round-topped opening in the belly, blazing behind a grate, a heavy gold-rimmed door frame
  const fz = 0.85, fy0 = 0.26, fy1 = 0.95, fx = 0.5;
  const outline = [];
  for (let k = 0; k <= 8; k++) { const a = Math.PI * (k / 8); outline.push([Math.cos(a) * fx, fy1 + Math.sin(a) * fx * 0.62]); }
  R.quad(fire, [-fx, fy0, fz], [fx, fy0, fz], [fx, fy1, fz], [-fx, fy1, fz]);
  for (let k = 0; k < 8; k++) { const a = outline[k], b = outline[k + 1]; R.tri(fire, { p: [0, fy1, fz] }, { p: [a[0], a[1], fz] }, { p: [b[0], b[1], fz] }); }
  for (let k = 0; k < 5; k++) { const x = -fx + 0.1 + (k * (2 * fx - 0.2)) / 4, h = fy1 + Math.sqrt(Math.max(0, 1 - (x / fx) ** 2)) * fx * 0.62; box(R, grate, x - 0.035, fy0, fz, x + 0.035, h, fz + 0.09, { skip: { n: true } }); }
  box(R, grate, -fx, 0.6, fz, fx, 0.67, fz + 0.09, { skip: { n: true } });
  for (let k = 0; k < 8; k++) {
    // the frame's arch: a raised gold band (its face and its outer edge down into the bronze)
    const a = outline[k], b = outline[k + 1];
    const oa = [a[0] * 1.28, fy1 + (a[1] - fy1) * 1.3], ob = [b[0] * 1.28, fy1 + (b[1] - fy1) * 1.3];
    const F = (q) => ({ p: [q[0], q[1], fz + 0.08], n: [0, 0, 1] });   // (it was a bow-tie quad: a sawtooth of holes)
    R.tri(gold, F(a), F(b), F(ob)); R.tri(gold, F(a), F(ob), F(oa));
    R.quad(gold, [oa[0], oa[1], fz + 0.08], [ob[0], ob[1], fz + 0.08], [ob[0], ob[1], fz - 0.12], [oa[0], oa[1], fz - 0.12]);
  }
  box(R, gold, -fx - 0.16, fy0 - 0.14, fz - 0.14, fx + 0.16, fy0, fz + 0.12);
  for (const s of [-1, 1]) box(R, gold, s > 0 ? fx : -fx - 0.14, fy0, fz - 0.14, s > 0 ? fx + 0.14 : -fx, fy1, fz + 0.12);
  // the heat leaking through seams in the casting: two glowing cracks
  for (const [x0, y0, x1, y1, z0, z1] of [[0.66, 0.52, 0.9, 0.3, 0.82, 0.62], [-0.66, 0.66, -0.92, 0.44, 0.82, 0.62]]) {
    R.quad(fire, [x0, y0 - 0.03, z0], [x1, y1 - 0.02, z1], [x1, y1 + 0.02, z1], [x0, y0 + 0.03, z0], { flip: x1 < x0 });
  }

  // ---- the head (J_HEAD at the neck's top): a broad bull's head at 1.6x. A thick neck rising out of the hump into a
  // wide skull, the face a short heavy wedge down to a broad muzzle; a heavy scowling brow over slanted burning eyes;
  // flared glowing nostrils; ears out under the horns; the horns rooted deep in the skull's corners, sweeping out and
  // up like a lyre, dark at the root, gilded at the tips; a gold ring through the nose
  R.part('m_head');
  const HS = 1.6;
  R.with(() => {
    R.scale(HS, HS, HS);
    // the neck: from inside the torso's top up into the skull
    skin(bronze, [hring(-0.32, 0.5, 0.44, 0.5, 10), hring(0.15, 0.51, 0.45, 0.5, 10), hring(0.5, 0.5, 0.42, 0.44, 10)]);
    // the skull and the face: one loft of flat-sided sections from the back of the skull forward and down to the
    // muzzle (a bull's broad forehead, wide jowls, a short heavy face; not a horse's tube)
    const zr = (z, yc, rx, up, dn, n = 10, sq = 2.5) => Array.from({ length: n }, (_, i) => {
      const t = (i / n) * Math.PI * 2, si = Math.sin(t), co = Math.cos(t), e = 2 / sq;
      return [rx * Math.sign(si) * Math.abs(si) ** e, yc + (co > 0 ? up : dn) * Math.sign(co) * Math.abs(co) ** e, z];
    });
    skin(bronze, [zr(-0.34, 0.46, 0.4, 0.26, 0.34), zr(-0.12, 0.5, 0.56, 0.36, 0.46), zr(0.18, 0.5, 0.62, 0.34, 0.5),
      zr(0.46, 0.38, 0.52, 0.32, 0.44), zr(0.72, 0.22, 0.42, 0.3, 0.34), zr(0.94, 0.1, 0.42, 0.27, 0.3), zr(1.08, 0.05, 0.36, 0.2, 0.22)],
    { cap0: true, cap1: true });
    // the muzzle: a broad dark pad on the face's front
    R.with(() => { R.translate(0, 0.0, 1.05); R.rotateX(10); lump(bronzeD, 0, 0, 0, 0.4, 0.2, 0.12, { segs: 10, lat: 4 }); });
    for (const s of [-1, 1]) {
      // flared nostrils on the pad, a forge-glow inside
      R.with(() => { R.translate(s * 0.21, 0.02, 1.12); R.rotateY(s * 30); R.rotateZ(s * -35); lump(glow, 0, 0, 0, 0.085, 0.04, 0.04, { segs: 6, lat: 3 }); });
      // the eyes: big slanted burning slits under the dark brow, on the face's front corners (their inner ends low: the
      // glare), seen from the front, the side and the fight camera above
      R.with(() => { R.translate(s * 0.36, 0.5, 0.6); R.rotateY(s * 30); R.rotateZ(s * 24); lump(glow, 0, 0, 0, 0.2, 0.085, 0.1, { segs: 8, lat: 3 }); });
      // the ears, out sideways under the horns
      R.with(() => { R.translate(s * 0.66, 0.5, -0.08); R.rotateZ(s * -110); R.scale(0.16, 0.4, 0.09); dome(R, bronzeD, 1, 1, 0, { segs: 6, rings: 2 }); });
      // the horn: rooted inside the skull, out sideways, sweeping up and curling in at the tip
      const P = spline([[s * 0.2, 0.7, 0.04], [s * 0.8, 0.86, 0.14], [s * 1.5, 1.22, 0.28], [s * 1.76, 1.92, 0.24], [s * 1.44, 2.46, 0.06]], 2);
      const K = P.length;
      const hc = (k) => { const t = k / (K - 1); return t < 0.5 ? mix(hex('#4a3420'), hex('#a8783e'), t / 0.5) : mix(hex('#a8783e'), hex('#ffe08a'), (t - 0.5) / 0.5); };
      tube(hornM, P, P.map((_, k) => 0.32 * (1 - k / (K - 1)) ** 0.9 + 0.025), P.map((_, k) => 0.3 * (1 - k / (K - 1)) ** 0.9 + 0.025), { n: 6, c: hc });
      R.with(() => { R.translate(s * 0.74, 0.86, 0.14); R.rotateZ(s * -74); band(gold, [[0.3, 0.07], [0.33, 0.0], [0.3, -0.08]], { segs: 8 }); });  // a gold band
    }
    // the brow: one heavy ridge across the forehead over the eyes, its middle dipping low (the scowl)
    tube(bronzeD, spline([[-0.68, 0.7, 0.2], [-0.38, 0.66, 0.54], [0, 0.55, 0.68], [0.38, 0.66, 0.54], [0.68, 0.7, 0.2]], 2),
      [0.07, 0.13, 0.15, 0.15, 0.14, 0.15, 0.15, 0.13, 0.07], [0.06, 0.1, 0.12, 0.12, 0.11, 0.12, 0.12, 0.1, 0.06], { n: 5, cap1: true, cap0: true, up: [0, 0, 1] });
    // the nose ring, hanging from the septum
    R.with(() => { R.translate(0, -0.06, 1.16); R.rotateX(20); tube(gold, Array.from({ length: 9 }, (_, k) => { const a = (k / 8) * Math.PI * 2 + Math.PI / 2; return [Math.cos(a) * 0.15, Math.sin(a) * 0.15 - 0.16, 0]; }), 0.04, 0.04, { n: 4, cap1: false, up: [0, 0, 1] }); });
    // the palate: a glowing maw seen when the jaw drops; fangs
    R.quad(glow, [-0.3, -0.06, 0.4], [0.3, -0.06, 0.4], [0.26, -0.22, 0.92], [-0.26, -0.22, 0.92], { flip: true });
    for (const s of [-1, 1]) for (const z of [0.6, 0.84]) beam(R, tooth, [s * 0.25, -0.04 - (z - 0.4) * 0.32, z], [s * 0.24, -0.24 - (z - 0.4) * 0.32, z + 0.02], 0.05, 0.01, { ends: true });
  });

  R.part('m_jaw');
  // the lower jaw (hinged at the back of the mouth: the rig's J_JAW), a glowing tongue-bed, fangs at the front, a
  // heavy chin; its back reaches up inside the head so an open jaw shows no gap at the hinge
  R.with(() => {
    R.scale(HS, HS, HS);
    tube(bronzeD, [[0, 0.02, -0.18], [0, -0.1, 0.06], [0, -0.18, 0.28], [0, -0.24, 0.46]], [0.36, 0.34, 0.31, 0.27], [0.2, 0.18, 0.16, 0.14], { n: 10, cap0: true, cap1: true });
    R.quad(glow, [-0.24, 0.0, 0.0], [0.24, 0.0, 0.0], [0.2, -0.1, 0.44], [-0.2, -0.1, 0.44]);
    for (const s of [-1, 1]) beam(R, tooth, [s * 0.19, -0.14, 0.42], [s * 0.18, 0.05, 0.44], 0.05, 0.01, { ends: true });
    lump(bronze, 0, -0.32, 0.3, 0.24, 0.14, 0.18, { segs: 8, lat: 3 });   // the chin's beard knot
  });

  // ---- the arms: the shoulder's great deltoid on the upper arm (round the joint: it covers the shoulder in every
  // pose), thick biceps, gold-rimmed pauldrons and bracers; great open hands, palms forward, fingers curling into a cup
  for (const [side, sx] of [['l', 1], ['r', -1]]) {
    R.part(`m_uarm_${side}`);
    // the pauldron: a cast bronze dome over the shoulder (round the joint: it covers the shoulder in every pose), a
    // gold rim, a horn-like spike out of its top
    lump(bronze, sx * 0.08, 0.0, -0.02, 0.8, 0.68, 0.76, { segs: 10, lat: 5 });
    R.with(() => { R.translate(sx * 0.08, 0, -0.02); band(gold, [[0.68, -0.46], [0.84, -0.35], [0.81, -0.23]], { segs: 8 }); });
    tube(hornM, [[sx * 0.3, 0.4, -0.04], [sx * 0.56, 0.84, -0.1], [sx * 0.74, 1.14, -0.16]], [0.2, 0.1, 0.02], [0.2, 0.1, 0.02],
      { n: 5, c: (k) => [hex('#4a3420'), hex('#a8783e'), hex('#ffe08a')][k] });
    skin(bronze, [hring(0.1, 0.56, 0.56, 0.56, 10), hring(-0.4, 0.6, 0.66, 0.56, 10), hring(-0.9, 0.53, 0.56, 0.48, 10),
      hring(-1.42, 0.44, 0.44, 0.42, 10)], { cap1: true });
    lump(bronze, 0, -1.35, 0, 0.47, 0.36, 0.47, { segs: 8, lat: 4 });                     // the elbow: round, for the bend
    R.part(`m_farm_${side}`);
    skin(bronze, [hring(0.18, 0.44, 0.44, 0.44, 10), hring(-0.2, 0.52, 0.5, 0.46, 10), hring(-0.7, 0.44, 0.42, 0.4, 10),
      hring(-1.14, 0.34, 0.31, 0.3, 10)], { cap0: true, cap1: true });
    R.with(() => { R.translate(0, -0.82, 0); band(gold, [[0.46, 0.18], [0.49, 0.0], [0.43, -0.2]], { segs: 8 }); });
    R.with(() => {
      // the hand: a thick rounded palm (its face +z), four fingers curling forward, the thumb out to the side
      R.translate(0, -1.12, 0);
      skin(bronze, [hring(0.02, 0.3, 0.2, 0.18, 8, { sq: 3 }), hring(-0.12, 0.42, 0.22, 0.19, 8, { sq: 3 }), hring(-0.42, 0.44, 0.2, 0.17, 8, { sq: 3 }),
        hring(-0.6, 0.4, 0.16, 0.13, 8, { sq: 3 })], { cap1: true });
      for (let k = 0; k < 4; k++) {
        const x = -0.3 + k * 0.2, l = k === 0 || k === 3 ? 0.44 : 0.54;
        tube(bronze, [[x, -0.52, 0.0], [x, -0.52 - l * 0.6, 0.08], [x, -0.52 - l, 0.3]], [0.1, 0.09, 0.07], [0.09, 0.08, 0.06], { n: 5 });
      }
      tube(bronze, [[sx * 0.3, -0.16, 0.02], [sx * 0.56, -0.36, 0.14], [sx * 0.66, -0.58, 0.3]], [0.13, 0.11, 0.08], [0.11, 0.095, 0.07], { n: 5 });
    });

    // ---- the legs: thick thighs (their tops inside the hips through every bend), a kneecap, gold greaves, a dark
    // shaggy fetlock and cloven hooves
    R.part(`m_thigh_${side}`);
    lump(bronze, 0, 0.02, 0, 0.66, 0.52, 0.66, { segs: 8, lat: 4 });                       // the hip ball: round the joint
    skin(bronze, [hring(0.0, 0.64, 0.66, 0.62, 10), hring(-0.4, 0.68, 0.7, 0.62, 10), hring(-0.9, 0.58, 0.6, 0.54, 10),
      hring(-1.5, 0.45, 0.46, 0.44, 10)], { cap1: true });
    R.part(`m_shin_${side}`);
    lump(bronze, 0, 0.0, 0.0, 0.47, 0.42, 0.47, { segs: 8, lat: 4 });                       // the knee: round for the bend
    lump(bronze, 0, 0.02, 0.32, 0.28, 0.24, 0.16, { segs: 6, lat: 3 });                     // the kneecap
    skin(bronze, [hring(0.05, 0.44, 0.44, 0.44, 10), hring(-0.35, 0.48, 0.5, 0.46, 10), hring(-1.0, 0.34, 0.34, 0.33, 10)]);
    R.with(() => { R.translate(0, -0.55, 0); band(gold, [[0.5, 0.14], [0.53, 0.0], [0.46, -0.2]], { segs: 10 }); });
    // the fetlock: a dark shaggy collar over the hooves
    skin(bronzeD, [hring(-0.95, 0.36, 0.36, 0.36, 8), hring(-1.1, 0.46, 0.5, 0.44, 8), hring(-1.22, 0.44, 0.5, 0.42, 8)], { cap1: true });
    // cloven hooves: two rounded toes each, wide at the ground, the cleft between
    for (const t of [-1, 1]) {
      skin(hoof, [hring(-1.12, 0.15, 0.28, 0.24, 8, { x0: t * 0.17, z0: 0.08 }), hring(-1.3, 0.18, 0.36, 0.28, 8, { x0: t * 0.18, z0: 0.12 }),
        hring(-1.5, 0.19, 0.42, 0.3, 8, { x0: t * 0.19, z0: 0.14, sq: 2.6 })], { cap1: true });
    }
  }
  paintBronze(R, ['bronze', 'bronzeD', 'mplate']);
  return R;
}

// The bronze's colour, per vertex (part-local): a dark warm base, polished highlights where the surface faces up, the
// lava's red bounce where it faces down, a darker band round the horizon (the metal's contrast), deep creases dark
// with a little verdigris (an occlusion pass per part), and a few green drips down the chest. No noise anywhere.
const DRIPS = [
  // part, x, side (+1 front), top y, length, half width
  ['m_torso', 1.0, 1, 2.1, 1.0, 0.13], ['m_torso', -0.46, 1, 1.95, 0.9, 0.1], ['m_torso', -1.08, 1, 2.15, 0.8, 0.12],
];
function paintBronze(R, names) {
  const BASE = hex('#7e4c26'), HI = hex('#ffd796'), LO = hex('#24120a'), BOUNCE = hex('#9a3414'), VERD = hex('#3e8c76');
  const byPart = new Map();
  for (const t of R.tris) { if (!byPart.has(t.part)) byPart.set(t.part, []); byPart.get(t.part).push(t); }
  for (const [part, tris] of byPart) {
    const V = makeVoxels(tris, { solidOf: (m) => (m === 'mouth' || m === 'fire' ? 0 : 2), voxel: 0.06 });
    const cache = new Map();
    for (const t of tris) {
      if (!names.includes(t.mat)) continue;
      const dark = t.mat === 'bronzeD';
      for (const v of t.v) {
        const p = v.p, n = v.n;
        const key = p.map((x) => x.toFixed(3)).join(',') + '|' + n.map((x) => x.toFixed(2)).join(',') + (dark ? 'd' : '');
        let c = cache.get(key);
        if (!c) {
          const ao = aoAt(V, [p[0] + n[0] * 0.03, p[1] + n[1] * 0.03, p[2] + n[2] * 0.03], n, { maxDist: 0.7, groundY: -1e9 });
          const up = Math.max(0, n[1]), down = Math.max(0, -n[1]), side = 1 - Math.abs(n[1]);
          c = BASE;
          c = mix(c, HI, up ** 1.6 * 0.72);
          c = mix(c, BOUNCE, down * 0.42);
          c = mix(c, LO, side ** 6 * 0.22);
          const cr = Math.max(0, Math.min(1, (0.85 - ao) / 0.5));
          c = mix(c, LO, cr * 0.62);
          if (part !== 'm_head' && part !== 'm_jaw') c = mix(c, VERD, cr * cr * 0.26);
          for (const [dp, x, sd, top, len, w] of DRIPS) {
            if (dp !== part) continue;
            const dx = Math.abs(p[0] - x);
            if (dx > w || p[1] > top || p[1] < top - len) continue;
            if (sd === 1 && n[2] < 0.2) continue;
            const g = (1 - dx / w) * (1 - (top - p[1]) / len);
            c = mix(c, VERD, Math.min(0.7, g * 1.2));
          }
          if (dark) c = mix(c, LO, 0.28);
          cache.set(key, c);
        }
        v.c = c;
      }
    }
  }
}
