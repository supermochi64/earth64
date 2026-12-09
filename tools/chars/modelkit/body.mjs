// Shared body builders: limbs, hands, shoes, face texture mapping. All in statue space (bind pose), see kit.mjs.
import { Shape, blob, tube, merge, add, sub, scl, norm, cross, dot, lerp } from './kit.mjs';


export const L = (part) => 'l_' + part, R = (part) => 'r_' + part;
export const SLOT = {
  l_arm: 'mario_left_arm', l_forearm: 'mario_left_forearm_shared_dl', r_arm: 'mario_right_arm', r_forearm: 'mario_right_forearm_shared_dl',
  l_thigh: 'mario_left_thigh', l_leg: 'mario_left_leg_shared_dl', l_foot: 'mario_left_foot',
  r_thigh: 'mario_right_thigh', r_leg: 'mario_right_leg_shared_dl', r_foot: 'mario_right_foot',
  butt: 'mario_butt', torso: 'mario_torso',
};
export const HEAD_SLOTS = (eyes) => [`mario_cap_on_eyes_${eyes}`, `mario_cap_off_eyes_${eyes}`];
export const EYES = ['front', 'half_closed', 'closed', 'right', 'left', 'up', 'down', 'dead'];
export const ALL_HEAD_SLOTS = EYES.flatMap(HEAD_SLOTS);
/** the eye states the game shows (right / left / up / down and every cap-off head fall back, docs/CHARACTERS.md) */
export const SHOWN_EYES = ['front', 'half_closed', 'closed', 'dead'];

/** put a left-side statue shape on the left part and its mirror on the right part */
export function both(ch, side, shape) {
  ch.put(SLOT['l_' + side], 'l_' + side, shape);
  ch.put(SLOT['r_' + side], 'r_' + side, shape.mirrorX());
}

/**
 * Arms: upper arm and forearm as capsules on Mario's bones (the round elbow end closes the joint in every pose; the
 * shoulder end hides in the torso, the wrist end in the hand). o: { upper: [r0, r1], fore: [r0, r1], col, cuff? }
 */
export function arms(ch, o) {
  const J = ch.J, seg = o.seg ?? 5;
  const sh = J.l_arm, el = J.l_forearm, wr = J.l_hand;
  // short sleeves: a flared sleeve end at `sleeve` (0..1 from the shoulder to the elbow), bare arm (foreCol) below
  const sv = o.sleeve;
  const upPts = sv ? [[lerp(sh, el, -0.2), o.upper[0]], [lerp(sh, el, sv), o.upper[0] + 2], [lerp(sh, el, sv + 0.02), o.upper[1] * 0.9], [el, o.upper[1]]]
    : [[lerp(sh, el, -0.2), o.upper[0]], [el, o.upper[1]]];
  const up = tube(upPts, { seg, col: o.col, capRings: [0, 1], side: [0, 1, 0] });
  both(ch, 'arm', sv ? up.paint((m) => (sub3len(m, sh) > (sv + 0.015) * sub3len(el, sh) ? o.foreCol : o.col)) : up);
  const fore = tube([[el, o.fore[0]], [lerp(el, wr, o.foreEnd ?? 0.9), o.fore[1]]], { seg, col: o.foreCol || o.col, capRings: [1, 0], side: [0, 1, 0] });
  both(ch, 'forearm', o.cuff ? fore.paint((m) => (sub3len(m, el) > (o.cuff.at ?? 0.7) * sub3len(wr, el) ? o.cuff.col : o.col)) : fore);
}
const sub3len = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** Legs: thigh + shin capsules, an optional trouser flare at the ankle. o: { thigh: [r0, r1], shin: [r0, r1], col, hem? } */
export function legs(ch, o) {
  const J = ch.J, seg = o.seg ?? 6;
  const hip = J.l_thigh, kn = J.l_leg, an = J.l_foot;
  const th = tube([[lerp(hip, kn, -0.3), o.thigh[0]], [kn, o.thigh[1]]], { seg, col: o.col, capRings: [0, 1], side: [1, 0, 0] });
  both(ch, 'thigh', th);
  const pts = [[kn, o.shin[0]], o.hem ? [lerp(kn, an, o.hem.at ?? 1.05), o.hem.r] : [lerp(kn, an, o.shinEnd ?? 1.0), o.shin[1]]];
  const sh = tube(pts, { seg, col: o.col, capRings: [1, 0], side: [1, 0, 0], ends: ['round', o.hem ? 'flat' : 'round'] });
  both(ch, 'leg', sh);
}

/** a chunky round shoe on the foot bone. o: { len, w, h, col, sole?, soleH, fwd } (statue space, ankle at J.l_foot) */
export function shoes(ch, o) {
  const an = ch.J.l_foot;
  const c = [an[0] + (o.dx ?? 0), (o.h ?? 64) * 0.5 + (o.lift ?? 0), an[2] + (o.fwd ?? 22)];
  let shoe = blob(c, [o.w / 2, o.h / 2, o.len / 2], {
    seg: o.seg ?? 7, rings: o.rings ?? 4, col: o.col, lat0: 0, lat1: 1,
    // a rounder, higher toe box and a narrower heel
    f: (d) => 1 + 0.1 * Math.max(0, d[2]) * (d[1] > -0.3 ? 1 : 0.5) - 0.08 * Math.max(0, -d[2]) + (o.toeUp ?? 0) * Math.max(0, d[2]) * Math.max(0, d[1]),
  }).map((p) => [p[0], Math.max(p[1], o.solY ?? 1), p[2]]).normals();
  if (o.sole) shoe = shoe.paint((m) => (m[1] < (o.soleH ?? 14) ? o.sole : o.col));
  // an ankle plug reaching up into the trousers (never a gap at the ankle)
  const plug = tube([[[an[0], an[1] + 30, an[2] - 2], o.plug ?? 26], [[an[0], c[1], an[2] + 2], (o.plug ?? 26) * 1.15]], { seg: 6, col: o.plugCol || o.col, capRings: [0, 0], ends: ['flat', 'open'] });
  both(ch, 'foot', merge(shoe, plug));
}

/**
 * Hands for both sides: fist, open mitt, peace sign (right), cap-holding (open), built in the hand bone's frame from
 * the bind-pose axes so they follow Mario's grips. o: { col, size }
 */
export function hands(ch, o) {
  const k = o.size ?? 1, seg = o.seg ?? 7;
  const wr = ch.J.l_hand, A = ch.axis.l_hand;
  // hand frame: a = along the bone (out of the wrist), b = back of the hand, s = thumb side
  const a = norm(A.x), b = norm(A.z), s = norm(cross(b, a));
  const P = (x, y, z) => add(wr, add(add(scl(a, x * k), scl(b, y * k)), scl(s, z * k)));
  const F = { x: s, y: a, z: b };   // blob frame: pole along the bone
  const fist = blob(P(40, 0, 0), [38 * k, 44 * k, 34 * k], { seg, rings: 4, col: o.col, frame: F, f: (d) => 1 + 0.12 * Math.max(0, d[1]) - 0.1 * Math.max(0, -d[1]) });
  const tdir = norm(add(a, scl(s, 0.35)));
  const thumbF = blob(P(26, -4, 30), [13 * k, 20 * k, 13 * k], { seg: 4, rings: 3, col: o.col, frame: { x: b, y: tdir, z: norm(cross(b, tdir)) } });
  const closed = merge(fist, thumbF);
  const palm = blob(P(48, 0, 0), [40 * k, 52 * k, 18 * k], { seg, rings: 4, col: o.col, frame: F, f: (d) => 1 + 0.14 * Math.max(0, d[1]) - 0.1 * Math.max(0, -d[1]) });
  const odir = norm(add(a, scl(s, 1.0)));
  const thumbO = blob(P(28, 2, 38), [12 * k, 24 * k, 11 * k], { seg: 4, rings: 3, col: o.col, frame: { x: b, y: odir, z: norm(cross(b, odir)) } });
  const open = merge(palm, thumbO);
  const fing = (off) => tube([[P(56, 4, off), 11 * k], [P(104, 4, off * 1.7), 10 * k]], { seg: 5, col: o.col, capRings: [0, 1] });
  const peace = merge(fist, thumbF, fing(-11), fing(13));
  const put = (slot, part, sh) => ch.put(slot, part, sh);
  put('mario_left_hand_closed', 'l_hand', closed); put('mario_left_hand_open', 'l_hand', open);
  put('mario_right_hand_closed', 'r_hand', closed.mirrorX()); put('mario_right_hand_open', 'r_hand', open.mirrorX());
  put('mario_right_hand_peace', 'r_hand', peace.mirrorX()); put('mario_right_hand_cap', 'r_hand', open.mirrorX());
}

/**
 * Split a head shape into skin and a textured face patch: vertices are projected onto the face plane (statue x, y;
 * the face looks +Z) and mapped to texels; triangles touching the rect [x0, x1] x [y0, y1] that face forward get the
 * texture (the rest of the texture is transparent, so clamping at its edge is invisible).
 */
export function faceMap(shape, tex, rect, { minNz = 0.2 } = {}) {
  const [x0, x1, y0, y1] = rect;
  const uvOf = (p) => [((p[0] - x0) / (x1 - x0)) * tex.w, ((y1 - p[1]) / (y1 - y0)) * tex.h];
  const inR = (p) => p[0] > x0 - 4 && p[0] < x1 + 4 && p[1] > y0 - 4 && p[1] < y1 + 4;
  const texT = [], skinT = [];
  for (const tri of shape.t) {
    const V = tri.map((i) => shape.v[i]);
    const nz = V.reduce((s, v) => s + v.n[2], 0) / 3;
    if (nz > minNz && V.some((v) => inR(v.p))) texT.push(tri); else skinT.push(tri);
  }
  const skin = new Shape(shape.v, skinT).compact();
  const face = new Shape(shape.v.map((v) => ({ ...v, uv: uvOf(v.p) })), texT, { tex }).compact();
  return { skin, face };
}
export { blob, tube, merge, Shape, dot, lerp };

/**
 * Eye patches: the head triangles around each eye are cut out and the hole is refilled with a small fan that lies on
 * the head surface, UV-mapped onto one 32 x 32 eye texture (the right eye mirrors it). The head (with holes) is
 * shared by every eye state; the patch (both eyes, ~60 triangles) is the small per-state mesh.
 * surf(p) -> a point projected onto the head surface; nrm(p) -> its normal. eye: { c: [x, y] (left eye), rx, ry }
 */
export function eyePatches(head, surf, nrm, eye) {
  const inside = (m) => { const dx = (Math.abs(m[0]) - eye.c[0]) / eye.rx, dy = (m[1] - eye.c[1]) / eye.ry; return dx * dx + dy * dy < 1 && m[2] > 0; };
  const holeT = head.t.filter((tri) => inside(centroid(head, tri)));
  const rest = new Shape(head.v, head.t.filter((tri) => !inside(centroid(head, tri))), head).compact();
  const key = (i) => head.v[i].p.map((x) => Math.round(x * 100)).join(',');
  const loopOf = (tris) => {
    const edges = new Map();
    for (const tri of tris) for (let e = 0; e < 3; e++) {
      const a = tri[e], b = tri[(e + 1) % 3], k1 = key(a) + '|' + key(b), k2 = key(b) + '|' + key(a);
      if (edges.has(k2)) edges.delete(k2); else edges.set(k1, [a, b]);
    }
    const next = new Map([...edges.values()].map(([a, b]) => [key(a), b]));
    const start = [...edges.values()][0][0], loop = [start];
    for (let i = 0; i < 200; i++) { const n = next.get(key(loop[loop.length - 1])); if (n === undefined || key(n) === key(start)) break; loop.push(n); }
    if (loop.length !== edges.size) console.warn(`eyePatches: hole boundary ${edges.size} edges, loop ${loop.length}`);
    return loop.map((i) => head.v[i]);
  };
  // the UV rect: a square around the (left) eye covering both holes (the right one mirrored)
  const loops = [1, -1].map((sx) => loopOf(holeT.filter((tri) => sx * centroid(head, tri)[0] > 0)));
  const ctr = [eye.c[0], eye.c[1]];
  const half = Math.max(...loops.flat().map((v) => Math.max(Math.abs(Math.abs(v.p[0]) - ctr[0]), Math.abs(v.p[1] - ctr[1])))) * 1.02;
  const uv = (p) => [(Math.abs(p[0]) - (ctr[0] - half)) / (2 * half), ((ctr[1] + half) - p[1]) / (2 * half)];
  const patches = loops.map((B, side) => {
    const sx = side ? -1 : 1;
    const v = [], t = [];
    const add3 = (p, n) => { v.push({ p, n, c: eye.col || [1, 1, 1], uv: uv(p) }); return v.length - 1; };
    const cen = surf([sx * ctr[0], ctr[1], 200]);
    // the inner normals blend the rim's (the head's own vertex normals), not the analytic surface's: the head is
    // Gouraud-shaded from its faceted normals, and a patch shaded otherwise shows as a lighter / darker square
    const cN = norm(B.reduce((a, bv) => [a[0] + bv.n[0], a[1] + bv.n[1], a[2] + bv.n[2]], [0, 0, 0]));
    const ci = add3(cen, cN);
    const ring = B.map((bv) => { const p = surf(lerp(bv.p, cen, 0.5)); return add3(p, norm([bv.n[0] + cN[0], bv.n[1] + cN[1], bv.n[2] + cN[2]])); });
    const bnd = B.map((bv) => add3(bv.p, bv.n));
    const n = B.length;
    for (let i = 0; i < n; i++) { const j = (i + 1) % n; t.push([bnd[i], bnd[j], ring[j]], [bnd[i], ring[j], ring[i]], [ring[i], ring[j], ci]); }
    const patch = new Shape(v, t);
    const [a, b, c] = patch.t[0];
    if (dot(crossN(v[a].p, v[b].p, v[c].p), nrm(v[a].p)) < 0) patch.t = patch.t.map(([x, y, z]) => [x, z, y]);
    return patch;
  });
  return { head: rest, patch: merge(...patches), rect: { half, ctr } };
}
const centroid = (s, tri) => { const P = tri.map((i) => s.v[i].p); return [(P[0][0] + P[1][0] + P[2][0]) / 3, (P[0][1] + P[1][1] + P[2][1]) / 3, (P[0][2] + P[1][2] + P[2][2]) / 3]; };
const crossN = (a, b, c) => cross(sub(b, a), sub(c, a));

/** a decal strip along a 2D polyline on the face (statue x, y), projected on the surface and lifted along the normal */
export function faceStrip(surf, nrm, pts, widths, col, lift = 1.6, depth = 0) {
  const v = [], t = [];
  pts.forEach((q, i) => {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    const d = [b[0] - a[0], b[1] - a[1]], l = Math.hypot(d[0], d[1]) || 1, nx = -d[1] / l, ny = d[0] / l;
    const w = Array.isArray(widths) ? widths[i] : widths;
    for (const s of [1, -1]) {
      const p0 = surf([q[0] + nx * w * s, q[1] + ny * w * s, 200]), n = nrm(p0);
      v.push({ p: add(p0, scl(n, lift)), c: col, n });
    }
  });
  const n = v.length;
  for (let i = 0; i + 1 < pts.length; i++) { const a = 2 * i, b = 2 * i + 1, c = 2 * i + 2, d = 2 * i + 3; t.push([a, b, d], [a, d, c]); }
  let s = new Shape(v, t);
  const [a, b, c] = s.t[0];
  const flip = dot(crossN(v[a].p, v[b].p, v[c].p), v[a].n) < 0;
  if (flip) s.t = s.t.map(([x, y, z]) => [x, z, y]);
  if (depth) {
    // side walls down to (lift - depth): a slab that shows its edges (ties, lapels)
    const base = v.slice(0, n).map((x) => ({ ...x, p: sub(x.p, scl(x.n, depth)) }));
    const top = v.slice(0, n).map((x) => ({ ...x }));
    const W = [], T = [];
    const wall = (i0, i1) => {   // quad between surface points i0 -> i1 (top) and their bases, facing outward
      const k = W.length;
      W.push(top[i0], top[i1], base[i1], base[i0]);
      T.push([k, k + 1, k + 2], [k, k + 2, k + 3]);
    };
    for (let i = 0; i + 1 < pts.length; i++) { wall(2 * i + 2, 2 * i); wall(2 * i + 1, 2 * i + 3); }
    wall(0, 1); wall(2 * pts.length - 1, 2 * pts.length - 2);
    let walls = new Shape(W.map((x) => ({ ...x, n: undefined, fixedN: false })), flip ? T : T.map(([x, y, z]) => [x, z, y]));
    walls = fixWindingAround(walls, v.slice(0, n)).normals();
    s.v.forEach((x) => { x.fixedN = true; });
    return merge(s, walls);
  }
  s.v.forEach((x) => { x.fixedN = true; });
  return s;
}

/**
 * A hair shell over the skull whose edge rolls INTO the skull along the hairline (no gap to look into, no step).
 * line(az) -> the hairline's elevation (d.y on the unit sphere) at azimuth az (radians, 0 = front, +pi/2 = his
 * left). Above it the radius is r x (1 + extra(d)); within `band` of it, it shrinks to r x `tuck`.
 */
export function hairShell(c, r, line, o = {}) {
  const tuck = o.tuck ?? 0.86, band = o.band ?? 0.28;
  const edge = (d) => d[1] - line(Math.atan2(d[0], d[2]));
  return blob(c, r, {
    seg: o.seg ?? 12, rings: o.rings ?? 7, twist: o.twist ?? true, col: o.col, frame: o.frame, phase: o.phase,
    f: (d) => { const t = smoothstep(-0.02, band, edge(d)); return tuck + (1 - tuck) * t + (o.extra ? o.extra(d) * t : 0); },
    cut: (m) => edge(norm(sub(m, c).map((x, i) => x / r[i]))) < -0.04,
  });
}
const smoothstep = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
/** piecewise-linear hairline over azimuth: pts = [[deg, elevation], ...] from 0 to 180 (mirrored for the right) */
export const hairline = (pts) => (az) => {
  const a = Math.abs(az) * 180 / Math.PI;
  for (let i = 0; i + 1 < pts.length; i++) if (a <= pts[i + 1][0]) { const t = (a - pts[i][0]) / (pts[i + 1][0] - pts[i][0]); return pts[i][1] + (pts[i + 1][1] - pts[i][1]) * t; }
  return pts[pts.length - 1][1];
};

/** orient a strip's wall triangles away from the strip's centre line */
function fixWindingAround(w, ref) {
  const c = scl(ref.reduce((a, x) => add(a, x.p), [0, 0, 0]), 1 / ref.length);
  let k = 0;
  for (const [a, b, cc] of w.t) { const nn = crossN(w.v[a].p, w.v[b].p, w.v[cc].p); const m = scl(add(add(w.v[a].p, w.v[b].p), w.v[cc].p), 1 / 3); const near = ref.reduce((best, x) => (Math.hypot(...sub(x.p, m)) < Math.hypot(...sub(best, m)) ? x.p : best), c); void near; k += dot(nn, sub(m, c)); }
  if (k < 0) w.t = w.t.map(([x, y, z]) => [x, z, y]);
  return w;
}

/** hips in two colours with a straight hem: two blobs that meet on a ring at height hemY (statue y), so the border
 *  between the top (sweater, jacket, shirt) and the trousers is a ring, not a zigzag of painted triangles */
export function hips(c, r, { hemY, top, bottom, seg = 8, ringsTop = 2, ringsBottom = 2 }) {
  const lh = Math.acos(Math.max(-0.95, Math.min(0.95, (hemY - c[1]) / r[1]))) / Math.PI;
  return merge(blob(c, r, { seg, rings: ringsTop, col: top, lat0: 0, lat1: lh }),
    blob(c, r, { seg, rings: ringsBottom, col: bottom, lat0: lh, lat1: 1 })).normals();
}


/**
 * Mitts (v2 hands, Mario-sized): a boxy fist with a knuckle ridge and a thumb wrapped across the front of the fingers,
 * an open mitten with a thumb standing off, a peace sign; built in the hand bone's frame like hands().
 * o: { col, size, seg (fist segments), thumbSeg, nail? }
 */
export function mitts(ch, o) {
  const k = o.size ?? 1, seg = o.seg ?? 8, rings = o.rings ?? 5, ts = o.thumbSeg ?? 5;
  const wr = ch.J.l_hand, A = ch.axis.l_hand;
  // (s = a x b = the bone's -y: in the A-pose forwards, with the palms towards the body -- Mario's thumb side. It was
  // b x a until 8 Dec 2026, which put every thumb at the back of the hand; tests/chars/hands_test.mjs checks it)
  const a = norm(A.x), b = norm(A.z), s = norm(cross(a, b));
  const P = (x, y, z) => add(wr, add(add(scl(a, x * k), scl(b, y * k)), scl(s, z * k)));
  const F = { x: s, y: a, z: b };   // blob frame: pole along the bone; x = thumb side, z = back of the hand
  // P(x, y, z): x along the bone from the wrist, y towards the back of the hand (-y = palm), z towards the thumb side.
  // Every finger / thumb is a capsule (round at both ends) whose base sits inside the hand, so nothing shows a cut
  // end, floats free or thins to a spike; all of them chunky like a toy's mitt.
  // (the base cap is inside the hand: one ring is enough there)
  const cap = (a0, a1, r0, r1) => tube([[a0, r0 * k], [a1, r1 * k]], { seg: ts, col: o.col, capRings: [1, 2], ends: ['round', 'round'] });
  // the fist: a rounded block, a little narrower at the wrist, a knuckle ridge at the front-back edge, a flatter palm
  const fist = blob(P(38, 0, 2), [44 * k, 38 * k, 33 * k], {
    seg, rings, col: o.col, frame: F, e: 0.72,
    f: (d) => 1 + 0.08 * Math.max(0, d[1]) * Math.max(0, d[2] + 0.2) - 0.12 * Math.max(0, -d[1]) - 0.05 * Math.max(0, -d[2]),
  });
  // the thumb: a fat capsule from the ball of the thumb (thumb side, near the wrist) across the curled fingers
  const thumbF = cap(P(20, -16, 34), P(50, -28, 10), 16, 14);
  const closed = merge(fist, thumbF);
  // the open hand: a rounded palm block, three chunky fingers side by side (their bases inside the palm, round tips
  // in a gentle arc), a short fat thumb close to the palm (a long thin thumb reads as a stick poking out)
  const palm = blob(P(40, 0, 0), [46 * k, 40 * k, 19 * k], {
    seg, rings, col: o.col, frame: F, e: 0.78,
    f: (d) => 1 - 0.1 * Math.max(0, -d[1]),
  });
  const fingers = [[-27, 88], [0, 96], [27, 90]].map(([z, x]) => cap(P(50, 1, z), P(x, 2, z * 1.12), 14.5, 13.5));
  const thumbO = cap(P(22, -6, 28), P(40, -8, 54), 17, 15);
  const open = merge(palm, ...fingers, thumbO);
  // the peace sign: the fist with two chunky fingers in a V, their bases inside the fist
  const peace = merge(fist, thumbF, cap(P(46, 6, -12), P(96, 8, -24), 15, 14), cap(P(46, 6, 14), P(96, 8, 32), 15, 14));
  ch.put('mario_left_hand_closed', 'l_hand', closed); ch.put('mario_left_hand_open', 'l_hand', open);
  // one mirrored open hand for both right-hand lists (the converter emits a mesh object once)
  const openR = open.mirrorX();
  ch.put('mario_right_hand_closed', 'r_hand', closed.mirrorX()); ch.put('mario_right_hand_open', 'r_hand', openR);
  ch.put('mario_right_hand_peace', 'r_hand', peace.mirrorX()); ch.put('mario_right_hand_cap', 'r_hand', openR);
  return { closed, open, peace };
}

/**
 * Shoes v2: a rounded upper on a real sole (a flat slab a little wider than the upper, in its own colour), and the
 * ankle plug up into the trousers. o: like shoes() + { soleH, soleCol, soleOut (how far the sole sticks out) }
 */
export function shoes2(ch, o) {
  both(ch, 'foot', shoe2(ch, o));
}
/**
 * One shoe (left foot, statue space) for shoes2: a single closed piece like Mario's -- the rounded upper comes down to
 * the sole's top edge, and the sole is the same outline carried straight down to the ground (flaring `soleOut` at the
 * bottom), in its own colour, with a flat tread. The two share their seam ring exactly: no step, no gap, no plate
 * sticking out (until Dec 2026 the sole was a separate slab 6 % wider than the upper and read as a detached plane).
 */
export function shoe2(ch, o) {
  const an = ch.J.l_foot, seg = o.seg ?? 8, sh = o.soleH ?? 14, flare = o.soleOut ?? 1.03;
  // (the upper is a dome whose widest ring sits just over the sole -- like Mario's shoe -- so the sole carries the
  // outline straight down instead of hiding under an overhang; the top stays where the old ellipsoid's was)
  const h = o.h ?? 64, top = h + sh * 0.6, cy = sh + (o.eq ?? 0.15) * h;
  const c = [an[0] + (o.dx ?? 0), cy, an[2] + (o.fwd ?? 22)];
  const r = [o.w / 2, top - cy, o.len / 2];
  const shapeF = (d) => 1 + 0.1 * Math.max(0, d[2]) * (d[1] > -0.3 ? 1 : 0.5) - 0.08 * Math.max(0, -d[2]) + (o.toeUp ?? 0) * Math.max(0, d[2]) * Math.max(0, d[1]);
  // the upper: the blob from the top down to the latitude where it meets the sole's top (y = sh), open there
  const lat1 = Math.acos(Math.max(-1, Math.min(1, (sh - c[1]) / r[1]))) / Math.PI;
  const rings = o.rings ?? 4;
  const upper = blob(c, r, { seg, rings, col: o.col, f: shapeF, lat1 });
  // its last ring (seg vertices, the open edge) put exactly at the sole's top
  const edge = upper.v.slice(upper.v.length - seg);
  for (const v of edge) v.p = [v.p[0], sh, v.p[2]];
  // the sole: a wall from that ring down to the ground (a little wider at the bottom), and the flat tread
  const v = [], t = [], n = seg;
  const mid = [c[0], 0, c[2]];
  for (const e of edge) v.push({ p: e.p.slice(), c: o.soleCol });
  for (const e of edge) v.push({ p: [mid[0] + (e.p[0] - mid[0]) * flare, 0.5, mid[2] + (e.p[2] - mid[2]) * flare], c: o.soleCol });
  for (const e of edge) v.push({ p: [mid[0] + (e.p[0] - mid[0]) * flare, 0.5, mid[2] + (e.p[2] - mid[2]) * flare], c: o.soleCol });
  v.push({ p: [mid[0], 0.5, mid[2]], c: o.soleCol, n: [0, -1, 0], fixedN: true });
  for (let j = 0; j < n; j++) {
    const a = j, b = (j + 1) % n;
    t.push([a, n + a, n + b], [a, n + b, b]);              // the wall (same winding as the blob's rings)
    t.push([2 * n + a, 3 * n, 2 * n + b]);                 // the tread fan
  }
  let sole = new Shape(v, t);
  // (the blob's rings run counter-clockwise outside; check the wall faces out, flip the fan to face down)
  const fo = (sh2, i) => { const [a, b, cc] = sh2.t[i].map((k) => sh2.v[k].p); return cross(sub(b, a), sub(cc, a)); };
  const w0 = sole.t[0].map((k) => sole.v[k].p), wc = scl(add(add(w0[0], w0[1]), w0[2]), 1 / 3);
  if (dot(fo(sole, 0), sub(wc, mid)) < 0) sole.t = sole.t.map((tr, i) => (i % 3 < 2 ? [tr[0], tr[2], tr[1]] : tr));
  if (fo(sole, 2)[1] > 0) sole.t = sole.t.map((tr, i) => (i % 3 === 2 ? [tr[0], tr[2], tr[1]] : tr));
  // smooth across the seam (the two pieces' normals averaged by position), the tread flat
  const body = merge(upper, sole);
  body.normals();
  const treadStart = upper.v.length + 2 * n;
  for (let k = treadStart; k < treadStart + n; k++) { body.v[k].n = [0, -1, 0]; body.v[k].fixedN = true; }
  // (the wall's bottom ring keeps the average of the wall and the tread: a softly rounded edge)
  const plug = tube([[[an[0], an[1] + 30, an[2] - 2], o.plug ?? 26], [[an[0], c[1], an[2] + 2], (o.plug ?? 26) * 1.15]], { seg: 6, col: o.plugCol || o.col, capRings: [0, 0], ends: ['flat', 'open'] });
  return merge(body, plug);
}

/** an ear: an outer shell flattened against the head and a darker bowl in it (reads at a distance like Mario's) */
export function ear(c, r, col, inner, { seg = 6, tilt = 0.15 } = {}) {
  const F = { x: [1, 0, 0], y: norm([0, 1, -tilt]), z: norm([0, tilt, 1]) };
  const shell = blob(c, r, { seg, rings: 3, col, frame: F });
  const bowl = blob(add(c, [r[0] * 0.55, -r[1] * 0.05, r[2] * 0.12]), [r[0] * 0.5, r[1] * 0.62, r[2] * 0.55], { seg: Math.max(4, seg - 2), rings: 2, col: inner, frame: F });
  return merge(shell, bowl);
}

/**
 * The far LOD's eyes: no hole in the head, a small grid lying `lift` units over the head surface that covers the
 * high LOD's UV rect exactly (rect from eyePatches), so it uses the same eye textures. Both eyes (right mirrored).
 */
export function floatPatch(surf, nrm, rect, col, { n = 3, lift = 2 } = {}) {
  const { half, ctr } = rect, out = [];
  for (const sx of [1, -1]) {
    const v = [], t = [];
    for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
      const u = i / n, w = j / n;
      const x = sx * (ctr[0] - half + 2 * half * u), y = ctr[1] + half - 2 * half * w;
      const p0 = surf([x, y, 200]), nn = nrm(p0);
      v.push({ p: add(p0, scl(nn, lift)), n: nn, c: col, uv: [u, w] });
    }
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const a = j * (n + 1) + i, b = a + 1, c = a + n + 1, d = c + 1;
      t.push([a, c, d], [a, d, b]);
    }
    const s = new Shape(v, t);
    const [a, b, c] = s.t[0];
    if (dot(cross(sub(v[b].p, v[a].p), sub(v[c].p, v[a].p)), v[a].n) < 0) s.t = s.t.map(([x, y, z]) => [x, z, y]);
    out.push(s);
  }
  return merge(...out);
}

/**
 * Hair shell v2: the grid follows the hairline, so the edge of the hair is a clean curve (hairShell cuts a sphere grid
 * and leaves a sawtooth). Columns run from the crown down to the hairline (line(az) = the hairline's elevation as the
 * unit direction's y), then one more ring rolls `tuck` into the head. o: { seg, rings, col, tuck, extra(d) }
 */
export function hairShell2(c, r, line, o = {}) {
  const seg = o.seg ?? 12, rings = o.rings ?? 6, tuck = o.tuck ?? 0.86, drop = o.drop ?? 0.1;
  const v = [], t = [], rows = [];
  const pt = (az, y, k) => {
    const s = Math.sqrt(Math.max(0, 1 - y * y)), d = [s * Math.sin(az), y, s * Math.cos(az)];
    return add(c, [d[0] * r[0] * k, d[1] * r[1] * k, d[2] * r[2] * k]);
  };
  const ex = (az, y) => { const s = Math.sqrt(Math.max(0, 1 - y * y)); return o.extra ? o.extra([s * Math.sin(az), y, s * Math.cos(az)]) : 0; };
  v.push({ p: o.offset ? add(pt(0, 1, 1 + ex(0, 1)), o.offset([0, 1, 0])) : pt(0, 1, 1 + ex(0, 1)), c: o.col });
  for (let i = 1; i <= rings + 1; i++) {
    const row = [];
    for (let j = 0; j < seg; j++) {
      const az = (2 * Math.PI * j) / seg, yh = line(Math.atan2(Math.sin(az), Math.cos(az)));   // line() wants -pi..pi
      const el0 = Math.PI / 2, elh = Math.asin(Math.max(-0.99, Math.min(0.99, yh)));
      let y, k;
      if (i <= rings) { const el = el0 - (el0 - elh) * (i / rings); y = Math.sin(el); k = 1 + ex(az, y) * (i === rings ? 0.35 : 1); }
      else { y = Math.sin(elh - drop); k = tuck; }
      let P = pt(az, y, k);
      // o.offset(d) -> [dx, dy, dz] in units: volume that is not radial (a swoop rising above the forehead); the
      // hairline ring takes a little of it, the tuck none
      if (o.offset && i <= rings) { const s = Math.sqrt(Math.max(0, 1 - y * y)), f = i === rings ? (o.offsetEdge ?? 0.15) : 1; P = add(P, scl(o.offset([s * Math.sin(az), y, s * Math.cos(az)]), f)); }
      row.push(v.length); v.push({ p: P, c: o.col });
    }
    rows.push(row);
  }
  for (let j = 0; j < seg; j++) t.push([0, rows[0][j], rows[0][(j + 1) % seg]]);
  for (let i = 0; i + 1 < rows.length; i++) for (let j = 0; j < seg; j++) {
    const a = rows[i][j], b = rows[i][(j + 1) % seg], cc = rows[i + 1][j], d = rows[i + 1][(j + 1) % seg];
    // mirror the quad diagonals across x so both sides of the hairline cut the same way
    if (Math.sin((2 * Math.PI * (j + 0.5)) / seg) >= 0) t.push([a, cc, d], [a, d, b]); else t.push([a, cc, b], [b, cc, d]);
  }
  let s = new Shape(v, t);
  // outward: the crown fan's first triangle must face up
  const [a, b, cc] = s.t[0];
  if (dot(cross(sub(v[b].p, v[a].p), sub(v[cc].p, v[a].p)), [0, 1, 0]) < 0) s.t = s.t.map(([x, y, z]) => [x, z, y]);
  return s.normals();
}

/**
 * Hair tufts: long flat blobs lying on a hair ellipsoid (c, r), each swept along `dir` (default back and a little up),
 * to sculpt a hair top. list = [[azimuth deg, elevation deg, half length, half width, lift], ...]; o.k(d) = the
 * shell's radius factor at unit direction d (so a tuft sits on an `extra`-shaped shell); o.col(m, centre, item) paints.
 */
export function hairTufts(c, r, list, o = {}) {
  const dir = o.dir || [0, 0.25, -1], th = o.thick ?? 11;
  return list.map((item) => {
    const [az, el, len, wid, lift] = item, a = (az * Math.PI) / 180, e = (el * Math.PI) / 180;
    // the shell surface at (azimuth, elevation): radial factor o.k and the non-radial o.offset (as hairShell2's)
    const S = (a, e) => {
      const d = [Math.cos(e) * Math.sin(a), Math.sin(e), Math.cos(e) * Math.cos(a)], k = o.k ? o.k(d) : 1;
      const p = [c[0] + d[0] * r[0] * k, c[1] + d[1] * r[1] * k, c[2] + d[2] * r[2] * k];
      return o.offset ? add(p, o.offset(d)) : p;
    };
    const p = S(a, e), h = 0.02;
    let z = norm(cross(sub(S(a + h, e), S(a - h, e)), sub(S(a, e + h), S(a, e - h))));
    if (dot(z, sub(p, c)) < 0) z = scl(z, -1);
    const bd = dot(dir, z);
    const y = norm([dir[0] - bd * z[0], dir[1] - bd * z[1], dir[2] - bd * z[2]]), x = cross(y, z);
    const ctr = add(p, scl(z, lift));
    const b = blob(ctr, [wid, len, th], { seg: o.seg ?? 5, rings: 3, col: o.base || [1, 0, 1], frame: { x, y, z } });
    return o.col ? b.paint((m) => o.col(m, ctr, item)) : b;
  });
}
