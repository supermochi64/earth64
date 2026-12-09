// Shared props for the temple's rooms (metres, the Model's transform stack). Each draws at the origin; callers
// translate / rotate. Front = +z unless noted.
import { box, prism, lathe, dome } from '../../../tools/landmarks/lib/shapes.mjs';

// a throne / chair facing +z: seat at seatH, back height backH; mats { wood, cushion, gold }
export function chair(M, mats, { w = 0.7, d = 0.65, seatH = 0.48, backH = 1.3, arms = true, crest = false } = {}) {
  const { wood, cushion, gold } = mats;
  const hw = w / 2, hd = d / 2;
  for (const [x, z] of [[-hw + 0.05, -hd + 0.05], [hw - 0.05, -hd + 0.05], [-hw + 0.05, hd - 0.05], [hw - 0.05, hd - 0.05]]) box(M, wood, x - 0.04, 0, z - 0.04, x + 0.04, seatH - 0.08, z + 0.04, { skip: { bottom: true } });
  box(M, wood, -hw, seatH - 0.1, -hd, hw, seatH - 0.02, hd);
  box(M, cushion, -hw + 0.04, seatH - 0.02, -hd + 0.06, hw - 0.04, seatH + 0.07, hd - 0.03, { skip: { bottom: true } });
  // the back (behind: -z)
  box(M, wood, -hw, seatH - 0.02, -hd, hw, backH, -hd + 0.08, { skip: { bottom: true } });
  box(M, cushion, -hw + 0.08, seatH + 0.12, -hd + 0.08, hw - 0.08, backH - 0.12, -hd + 0.11, { skip: { bottom: true, n: true } });
  if (gold) box(M, gold, -hw - 0.02, backH, -hd - 0.01, hw + 0.02, backH + 0.06, -hd + 0.09);
  if (crest && gold) M.with(() => { M.translate(0, backH + 0.06, -hd + 0.04); prism(M, gold, 4, 0.18, 0, 0.3, { r1: 0.02, a0: 45 }); });
  if (arms) for (const sx of [-1, 1]) {
    box(M, wood, sx * hw - 0.05, seatH + 0.07, -hd + 0.08, sx * hw + 0.05, seatH + 0.3, hd - 0.02, { skip: { bottom: true } });
    if (gold) box(M, gold, sx * hw - 0.055, seatH + 0.3, hd - 0.1, sx * hw + 0.055, seatH + 0.34, hd, { skip: { bottom: true } });
  }
}

// a tall candle stand (gold): base, shaft, drip pan, the candle and its flame (emissive mats)
export function candleStand(M, mats, h = 1.8) {
  const { gold, wax, flame } = mats;
  if (h > 0.5) lathe(M, gold, [[0.2, 0], [0.09, 0.1], [0.035, 0.28], [0.035, h - 0.08], [0.12, h], [0.0, h + 0.001]], { segs: 6 });
  else prism(M, gold, 4, 0.08, 0, h, { r1: 0.1, a0: 45 });
  prism(M, wax, 4, 0.045, h, h + 0.28, { top: wax, a0: 45 });
  if (flame) M.with(() => { M.translate(0, h + 0.28, 0); prism(M, flame, 4, 0.035, 0, 0.12, { r1: 0, a0: 45 }); });
}

// a pillar on a square plinth: shaft radius r, height h (to the capital), a lotus / lily capital, a globe on top
export function greatPillar(M, mats, { r = 0.45, h = 6.0, globe = null } = {}) {
  const { bronze, bronzeD, plinth, globeMat, gold } = mats;
  box(M, plinth, -0.75, 0, -0.75, 0.75, 0.5, 0.75, { skip: { bottom: true } });
  box(M, plinth, -0.62, 0.5, -0.62, 0.62, 0.75, 0.62, { skip: { bottom: true } });
  lathe(M, bronzeD, [[0.6, 0.75], [0.6, 0.85], [0.5, 0.95], [r, 1.05]], { segs: 12 });
  prism(M, bronze, 12, r, 1.05, h, { r1: r * 0.92, smooth: true });
  // bands
  for (const y of [1.3, h - 0.3]) prism(M, bronzeD, 12, r + 0.04, y, y + 0.12, { r1: r + 0.04, smooth: true });
  // the lily capital: a flaring bowl with petals
  lathe(M, gold, [[r * 0.92, h], [r * 1.25, h + 0.35], [r * 1.6, h + 0.7], [r * 1.5, h + 0.85], [r * 1.1, h + 0.9]], { segs: 12 });
  for (let k = 0; k < 8; k++) M.with(() => {
    M.rotateY(k * 45); M.translate(r * 1.2, h + 0.3, 0);
    M.quad(bronzeD, [0, 0, -0.18], [0, 0, 0.18], [0.35, 0.55, 0.1], [0.35, 0.55, -0.1]);
    M.quad(bronzeD, [0, 0, 0.18], [0, 0, -0.18], [0.35, 0.55, -0.1], [0.35, 0.55, 0.1]);
  });
  box(M, bronzeD, -r * 1.3, h + 0.9, -r * 1.3, r * 1.3, h + 1.0, r * 1.3);
  if (globe) M.with(() => {
    M.translate(0, h + 1.0, 0);
    lathe(M, gold, [[0.25, 0], [0.12, 0.12], [0.1, 0.2]], { segs: 8 });
    M.translate(0, 0.2 + 0.55, 0);
    // a sphere: two domes
    dome(M, globeMat, 0.55, 0.55, 0, { segs: 10, rings: 4 });
    M.with(() => { M.scale(1, -1, 1); dome(M, globeMat, 0.55, 0.55, 0, { segs: 10, rings: 4 }); });
    // a meridian ring
    M.with(() => { M.rotateY(90); ringXY(M, gold, 0.6, 0.03, 16); });
  });
}

// a ring in the xy plane (radius R, flat band width w), both faces
export function ringXY(M, mat, R, w, n = 16) {
  for (let k = 0; k < n; k++) {
    const a = (k / n) * Math.PI * 2, b = ((k + 1) / n) * Math.PI * 2;
    const P = (t, rr) => [Math.cos(t) * rr, Math.sin(t) * rr, 0];
    M.quad(mat, P(a, R - w), P(b, R - w), P(b, R + w), P(a, R + w));
    M.quad(mat, P(b, R - w), P(a, R - w), P(a, R + w), P(b, R + w));
  }
}

// a small officer's column (Wisdom / Strength / Beauty): plinth, shaft, capital
export function smallColumn(M, mats, h = 1.1, style = 0) {
  const { stone, gold } = mats;
  box(M, stone, -0.16, 0, -0.16, 0.16, 0.12, 0.16, { skip: { bottom: true } });
  prism(M, stone, 8, 0.09, 0.12, h - 0.12, { r1: 0.08, smooth: true });
  if (style === 0) { box(M, gold, -0.15, h - 0.12, -0.12, 0.15, h, 0.12); } // ionic: volutes block
  else if (style === 1) { box(M, stone, -0.13, h - 0.1, -0.13, 0.13, h, 0.13); } // doric
  else { lathe(M, gold, [[0.08, h - 0.15], [0.14, h - 0.05], [0.15, h]], { segs: 8 }); } // corinthian
}

// a desk facing +z (a person sits at +z... the front panel faces -z): w x d, h
export function desk(M, mats, w = 1.6, d = 0.8, h = 0.78) {
  const { wood, top, gold } = mats;
  box(M, top, -w / 2 - 0.03, h - 0.05, -d / 2 - 0.03, w / 2 + 0.03, h, d / 2 + 0.03);
  box(M, wood, -w / 2, 0, -d / 2, w / 2, h - 0.05, -d / 2 + 0.05, { skip: { bottom: true } });
  for (const sx of [-1, 1]) box(M, wood, sx * w / 2 - 0.05 * (sx > 0 ? 1 : 0), 0, -d / 2, sx * w / 2 + 0.05 * (sx < 0 ? 1 : 0), h - 0.05, d / 2, { skip: { bottom: true } });
  if (gold) box(M, gold, -w / 2, h - 0.12, -d / 2 - 0.01, w / 2, h - 0.08, -d / 2 + 0.06);
}

// a long bench facing +z: length L along x
export function bench(M, mats, L = 4) {
  const { wood, cushion } = mats;
  box(M, wood, -L / 2, 0, -0.25, L / 2, 0.4, 0.25, { skip: { bottom: true } });
  box(M, cushion, -L / 2 + 0.03, 0.4, -0.22, L / 2 - 0.03, 0.47, 0.24, { skip: { bottom: true } });
  box(M, wood, -L / 2, 0.4, -0.3, L / 2, 1.0, -0.22, { skip: { bottom: true } });
}
