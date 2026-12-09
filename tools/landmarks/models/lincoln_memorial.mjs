// Lincoln Memorial, Washington D.C. (1914-1922, Henry Bacon; statue Daniel Chester French): a Greek Doric temple of
// white Colorado Yule marble at the west end of the Mall, facing east down the Reflecting Pool. Model frame = OSM's
// (x east = the front, z south, bearing 0), everything from OSM's building:parts (ways 443679930-83):
// - the terrace: a granite retaining wall round a lawn (x -28.2 .. 36, z +-39, way 904320600), its top at 4.3 m over
//   the plaza at the foot of the steps (the origin's level);
// - the steps (the Lincoln Steps): 23 steps (x 35.9 -> 28.7, the lower flight cut into the terrace's front), the
//   landing, 18 steps (x 23.2 -> 18.5) up the three great stylobate steps (5.3 / 6.3 / 7.3 m);
// - the peristyle of 36 fluted Doric columns (2.45 m, 4.92 m apart, 12 along the long east / west sides at x +-17.05,
//   8 along the ends at z +-27.1; 7.3 -> 20.4 m), two more in antis in the open east front of the cella;
// - the entablature (20.4 -> 24.4): plain architrave, the frieze with the names of the 36 states between double
//   wreaths over each column, the cornice with its cresting;
// - the attic set back (x +-13.5, z +-21.7, to 30 m) with festoons held by eagles and the 48 states' names;
// - inside, the central chamber with the seated Lincoln (5.8 m) on his pedestal (3 m), the inscription above, two
//   rows of four Ionic columns towards the side chambers, the skylit ceiling.
import { prism, box, extrude, polyFill, stairs, rect, lathe } from '../lib/shapes.mjs';
import { loft } from '../lib/loft.mjs';
import { Canvas, hex, mix, scale, noise2 } from '../lib/tex.mjs';

export const SPEC = {
  id: 'lincoln_memorial', name: 'Lincoln Memorial', wikidata: 'Q213559',
  lat: 38.889272, lon: -77.050172, bearing: 0, heightM: 30,
  osm: ['way/398769543'], refRadius: 80,
  // (the anchor is the OSM outline's centre and the model is in OSM's frame: no fit -- the terrace footprint is a
  // different shape from the building outline)
  fit: { enabled: false },
  // the ground under the terrace and the plaza is flattened to the plaza's level (the median of the plaza strip)
  groundRing: [[36.5, -14], [36.5, 14], [46, 14], [46, -14]],
  // (no impostor: two crossed cards cannot show a long colonnade; the far mesh stays to the horizon)
  lodM: { near: 62, mid: 240, far: 20000 },
  budget: { near: 9000, mid: 3600, far: 1100, collision: 1500 },
};
const MARBLE = hex('#efece4'), MARBLE_D = hex('#cdc7bb'), GRANITE = hex('#c3b9aa'), GRANITE_D = hex('#a79d8f');
const LAWN = hex('#6c9548'), FLOOR = hex('#cbb7a1'), LIME = hex('#ddd4c3'), CEIL = hex('#b9a985'), SHADOWIN = hex('#8f877a');
const T = 4.3;                      // the terrace's top over the plaza
const S1 = 5.3, S2 = 6.3, ST = 7.3; // the stylobate steps
const CT = 20.4, EA = 21.6, EF = 23.2, ET = 24.4, AT = 30; // capitals' top, architrave, frieze, cornice, attic top
const CX = 17.05, CZ = 27.1, SP = 4.92; // the peristyle's column lines and spacing
const KX0 = -12.4, KX1 = 12.6, KZ = 20.4; // the cella's outer walls
const AX = 13.5, AZ = 21.7;         // the attic
const TX0 = -28.2, TX1 = 36, TZ = 39.2; // the terrace wall

export function build(M) {
  const near = M.near, far = M.far;
  // ---- textures
  M.tex('marble', () => { const c = new Canvas(32, 32, MARBLE), N = noise2(4); c.ashlar(6, 20, 0.95, { seed: 3, vary: 0.015 }); c.map((x, y, k) => scale(k, 0.98 + 0.04 * N(x / 5, y / 7))); c.fmt = 'ci8'; return c; });
  M.tex('granite', () => { const c = new Canvas(32, 32, GRANITE); c.ashlar(5, 14, 0.9, { seed: 8, vary: 0.04 }).grain(0.05, 1, 9); c.fmt = 'ci8'; return c; });
  // the fluted shaft: 4 flutes a repeat (5 repeats = 20 flutes), arrises light, the flutes' hollows shaded
  M.tex('flutes', () => {
    const c = new Canvas(32, 16, MARBLE);
    c.map((x, y, k) => { const t = ((x + 0.5) % 8) / 8, s = 0.86 + 0.16 * Math.sin(t * Math.PI) ** 0.6; return scale(k, t < 0.08 || t > 0.92 ? 1.03 : s); });
    c.fmt = 'ci4'; return c;
  });
  // the frieze, one bay (4.92 m x 1.6 m) from a column's centre: the double wreath over the column (split by the
  // edges) and the state's name between (strokes)
  M.tex('frieze', () => {
    const c = new Canvas(64, 16, MARBLE), d = scale(MARBLE, 0.74), m = scale(MARBLE, 0.86);
    c.rect(0, 0, 64, 1.2, scale(MARBLE, 0.8)); c.rect(0, 14.8, 64, 1.2, scale(MARBLE, 0.84));
    for (const x of [0, 64]) { c.ring(x - 5.5, 8, 3.2, 4.8, m); c.ring(x + 5.5, 8, 3.2, 4.8, m); c.ellipse(x - 5.5, 8, 1.2, 1.2, d); c.ellipse(x + 5.5, 8, 1.2, 1.2, d); }
    for (let j = 0; j < 7; j++) c.rect(19 + j * 3.8, 6.6, 2.6, 3, d);
    c.blur(0); c.fmt = 'ci8'; return c;
  });
  // the attic, one bay (4.92 x 5.6 m): an eagle over each column holding the festoons that swag between, the name
  // panels above, the moulded base and the cap
  M.tex('attic', () => {
    const c = new Canvas(64, 64, MARBLE), d = scale(MARBLE, 0.78), g = scale(MARBLE, 0.84);
    c.rect(0, 0, 64, 4, scale(MARBLE, 0.86)); c.rect(0, 4, 64, 1, scale(MARBLE, 0.95));
    c.rect(0, 58, 64, 6, scale(MARBLE, 0.88)); c.rect(0, 57, 64, 1, scale(MARBLE, 0.8));
    for (let j = 0; j < 6; j++) c.rect(14 + j * 6.2, 13, 4.4, 4, d);                            // a name
    // the festoon: a sagging garland from one eagle to the next
    c.shape((x, y) => { const t = x / 64, yc = 32 + 14 * Math.sin(t * Math.PI); return y > yc - 3.5 && y < yc + 3.5 && x > 5 && x < 59; }, g);
    c.shape((x, y) => { const t = x / 64, yc = 32 + 14 * Math.sin(t * Math.PI); return Math.abs(y - yc) < 1 && x > 7 && x < 57 && (Math.floor(x / 3) % 2 === 0); }, d);
    for (const x of [0, 64]) { c.poly([[x - 6, 26], [x, 20], [x + 6, 26], [x + 3, 34], [x - 3, 34]], d); c.ellipse(x, 22, 2, 2.2, g); } // the eagles
    c.fmt = 'ci8'; return c;
  });
  // the cornice's cresting (antefixae) against the sky, a cut-out strip
  M.tex('cresting', () => { const c = new Canvas(32, 8, MARBLE); c.cut((x, y) => { const t = (x % 8) / 8; return y < 8 * Math.abs(t - 0.5) * 1.6 - 0.2; }); c.fmt = 'ci4'; return c; });
  // the inscription over the statue: "IN THIS TEMPLE / AS IN THE HEARTS OF THE PEOPLE / ..." as five lines of strokes
  M.tex('inscription', () => {
    const c = new Canvas(64, 32, LIME), d = scale(LIME, 0.62);
    const lines = [[18, 6], [8, 11], [10, 16], [14, 21], [20, 26]];
    for (const [w, y] of lines) for (let x = 32 - w; x < 32 + w; x += 2.4) c.rect(x, y, 1.6, 2.4, d);
    c.fmt = 'ci4'; return c;
  });
  M.tex('lawn', () => { const c = new Canvas(32, 32, LAWN); c.grain(0.1, 2, 6); c.fmt = 'ci4'; return c; });
  // (the far tier's colonnade: a band of light shafts on the shaded cella, as a vertex-coloured box would lose them)
  const marble = far ? M.mat('marble_far', { color: scale(MARBLE, 0.98), lum: 1.25 }) : M.mat('marble', { tex: 'marble', texM: [4, 4], lum: 1.25 });
  const plain = M.mat('plain', { color: MARBLE, lum: 1.25 });
  const shade = M.mat('shade', { color: MARBLE_D, lum: 1.1 });
  const flutes = M.mat('flutes', { tex: 'flutes', texM: [1, 4], lum: 1.25 });
  const frieze = far ? M.mat('frieze_far', { color: scale(MARBLE, 0.93), lum: 1.25 }) : M.mat('frieze', { tex: 'frieze', texM: [SP, EF - EA], cmt: 2, lum: 1.25 });
  const attic = far ? M.mat('attic_far', { color: scale(MARBLE, 0.92), lum: 1.25 }) : M.mat('attic', { tex: 'attic', texM: [SP, AT - ET], cmt: 2, lum: 1.25 });
  const granite = far ? M.mat('granite_far', { color: scale(GRANITE, 0.95) }) : M.mat('granite', { tex: 'granite', texM: [4, 4] });
  const coping = M.mat('coping', { color: GRANITE_D });
  const lawn = M.mat('lawn', { tex: 'lawn', texM: [4, 4] });
  const floorM = M.mat('floor', { color: FLOOR });
  const lime = M.mat('lime', { color: LIME });
  const ceil = M.mat('ceiling', { color: CEIL });
  const dim = M.mat('dim', { color: SHADOWIN });
  const statueM = M.mat('statue', { color: hex('#ebe8e0'), lum: 1.1 });
  const insc = M.mat('inscription', { tex: 'inscription', texM: [9, 4.5], cms: 2, cmt: 2 });
  const crest = M.mat('cresting', { tex: 'cresting', texM: [2, 0.5], layer: 'alpha', cull: false, cmt: 2 });

  // ---- the terrace: the retaining wall (down to -6 m: the ground round it may fall away), the lawn, the coping, the
  // granite walk round the stylobate; the lower flight is cut into its front (z -12 .. 12)
  const LF = 12; // (the lower flight's half width)
  {
    const ring = [[TX0, -TZ], [TX0, TZ], [TX1, TZ], [TX1, LF], [28.7, LF], [28.7, -LF], [TX1, -LF], [TX1, -TZ]];
    extrude(M, granite, ring, -6, T, { vTop: 0 });
    // (the coping: a band round the top, 0.5 m wide, open at the lower flight's head: a chain from the flight's south
    // side round the terrace to its north side, CCW from above; from the wall's face 0.5 m in, mitred corners)
    if (!far) {
      const chain = [[28.7, -LF], [TX1, -LF], [TX1, -TZ], [TX0, -TZ], [TX0, TZ], [TX1, TZ], [TX1, LF], [28.7, LF]];
      const off = (d) => chain.map((p, i) => {
        const nOf = (a, b) => { const L = Math.hypot(b[0] - a[0], b[1] - a[1]); return [-(b[1] - a[1]) / L, (b[0] - a[0]) / L]; };
        const n0 = i > 0 ? nOf(chain[i - 1], p) : null, n1 = i < chain.length - 1 ? nOf(p, chain[i + 1]) : null;
        const n = n0 && n1 ? [n0[0] + n1[0], n0[1] + n1[1]] : n0 || n1;
        return [p[0] + n[0] * d, p[1] + n[1] * d]; // (right angles: the summed normals are the mitre)
      });
      // (flush with the retaining wall's face, from its top up: an overhang's underside, 4 m over the ground,
      // bakes black -- its AO rays all meet the ground plane -- a hard black hairline under the coping)
      const O = off(0), I = off(-0.5), y0 = T, yi = T + 0.02, y1 = T + 0.35;
      for (let i = 0; i + 1 < chain.length; i++) {
        const [a, b, c, d] = [O[i], O[i + 1], I[i + 1], I[i]];
        M.quad(coping, [a[0], y0, a[1]], [b[0], y0, b[1]], [b[0], y1, b[1]], [a[0], y1, a[1]]);
        M.quad(coping, [c[0], yi, c[1]], [d[0], yi, d[1]], [d[0], y1, d[1]], [c[0], y1, c[1]]);
        M.quad(coping, [a[0], y1, a[1]], [b[0], y1, b[1]], [c[0], y1, c[1]], [d[0], y1, d[1]]);
      }
      for (const [o, ii] of [[O[0], I[0]], [I.at(-1), O.at(-1)]]) M.quad(coping, [o[0], y0, o[1]], [ii[0], y0, ii[1]], [ii[0], y1, ii[1]], [o[0], y1, o[1]], { flip: true });
    }
    // the top: lawn between the coping and a 3.5 m granite walk round the stylobate (the walk also fills the landing)
    const walk = rect(-24.3, -34.1, 23.2, 34.1);
    const inner = [[TX0 + 0.25, -TZ + 0.25], [TX0 + 0.25, TZ - 0.25], [TX1 - 0.25, TZ - 0.25], [TX1 - 0.25, LF + 0.25], [28.7, LF + 0.25], [28.7, -LF - 0.25], [TX1 - 0.25, -LF - 0.25], [TX1 - 0.25, -TZ + 0.25]];
    if (!far) {
      // (the lawn as rectangles round the walk, the landing and the lower flight's cut: a fill with the walk as a
      // hole ran under the landing, 1 cm below it -- z-fighting over 160 m2)
      void inner; void walk;
      const lx0 = TX0 + 0.25, lx1 = TX1 - 0.25, lz = TZ - 0.25, lf = LF + 0.25;
      for (const r of [rect(lx0, -lz, lx1, -34.1), rect(lx0, 34.1, lx1, lz), rect(lx0, -34.1, -24.3, 34.1), rect(23.2, -34.1, lx1, -14.4), rect(23.2, 14.4, lx1, 34.1),
        rect(28.7, -14.4, lx1, -lf), rect(28.7, lf, lx1, 14.4)]) polyFill(M, lawn, r, T + 0.02);
      // (the walk round the stylobate as four strips: a ring-with-hole fill makes long overlapping slivers)
      for (const r of [rect(-24.3, -34.1, 23.2, -30.7), rect(-24.3, 30.7, 23.2, 34.1), rect(-24.3, -30.7, -20.9, 30.7), rect(20.8, -30.7, 23.2, 30.7)]) polyFill(M, granite, r, T + 0.03);
    } else polyFill(M, M.mat('lawn_far', { color: LAWN }), ring, T);
    M.colPrism(ring, -6, T, { topKind: 'floor' });
    // the landing between the flights (x 23.2 -> 28.7)
    if (!far) polyFill(M, granite, rect(23.2, -14.4, 28.7, 14.4), T + 0.03);
  }
  // ---- the stylobate: three great steps of 1 m (5.3, 6.3, 7.3), cut at the front by the upper flight
  for (const [y0, y1, hx, hz] of [[T - 0.2, S1, 20.85, 30.65], [S1, S2, 20.0, 29.8], [S2, ST, 18.6, 28.7]]) {
    extrude(M, marble, rect(-hx, -hz, hx, hz), y0, y1);
    // (the top step round the cella's floor, cut on its outline: the floor 1 cm over the marble z-fought)
    if (y1 === ST && !far) {
      const xs = [-hx, KX0 + 0.9, KX1, hx], zs = [-hz, -(KZ - 0.9), KZ - 0.9, hz];
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) if (i !== 1 || j !== 1) polyFill(M, marble, rect(xs[i], zs[j], xs[i + 1], zs[j + 1]), y1);
    } else polyFill(M, marble, rect(-hx, -hz, hx, hz), y1);
    M.colBox(-hx, y0, -hz, hx, y1, hz, { topKind: 'floor' });
  }
  // ---- the steps: the lower flight (23, x 35.9 -> 28.7, to the landing at 4.3), the upper (18, x 23.2 -> 18.5)
  const flight = (xLow, xHigh, w, y0, y1, cheek) => M.with(() => {
    // (stairs() climbs along +z: turned so +z runs towards -x)
    M.rotateY(90);
    if (near) stairs(M, marble, 0, -xLow, w, xLow - xHigh, y0, y1 - y0, { sides: cheek });
    else {
      // (mid / far: the flight as a ramp with its cheeks, a step texture would shimmer)
      M.quad(marble, [-w / 2, y0, -xLow], [w / 2, y0, -xLow], [w / 2, y1, -xHigh], [-w / 2, y1, -xHigh], { flip: true });
      void cheek;
    }
  });
  flight(35.9, 28.7, 2 * LF, 0, T, granite);
  flight(23.2, 18.6, 28.4, T, ST, marble);
  if (!near) M.colQuad('stair', [35.9, 0, -LF], [35.9, 0, LF], [28.7, T, LF], [28.7, T, -LF]);
  // the upper flight's cheek blocks (the stylobate steps' ends either side of it)
  for (const s of [-1, 1]) {
    const z0 = s * 14.2, z1 = s * 15.4;
    box(M, marble, 18.5, T, Math.min(z0, z1), 23.2, ST - 0.6, Math.max(z0, z1), { skip: { bottom: true } });
  }
  // the plaza at the foot (x 35.9 .. 46.1) and the first three steps down (x 46.1 .. 47.4) towards the Mall
  if (!far) {
    polyFill(M, granite, rect(35.9, -16, 46.1, 16), 0.04);
    M.with(() => { M.rotateY(90); if (near) stairs(M, granite, 0, -47.4, 32, 1.3, -0.45, 0.45, { sides: null, collide: true }); });
    M.colFloor(rect(35.9, -16, 46.1, 16), 0.04);
  }

  // ---- the peristyle: 36 fluted Doric columns (no base), echinus and abacus; two in antis at the cella's front
  const xs = [], zs = [];
  for (let k = 0; k < 12; k++) zs.push(-27.1 + k * SP);       // along the long sides (x = +-CX)
  for (let k = 0; k < 8; k++) xs.push(-17.0 + k * (34.0 / 7)); // along the ends (z = +-CZ)
  const cols = [];
  for (const z of zs) cols.push([CX, z], [-CX, z]);
  for (const x of xs.slice(1, -1)) cols.push([x, CZ], [x, -CZ]);
  const antis = [[12.6, -2.75], [12.6, 2.6]];
  const doric = (x, z) => M.with(() => {
    M.translate(x, 0, z);
    if (far) { box(M, plain, -0.95, ST, -0.95, 0.95, CT - 0.9, 0.95, { skip: { bottom: true, top: true } }); return; }
    const ns = near ? 12 : 6;
    // (entasis: 1.14 at the foot, 1.10 at a third, 0.90 under the capital)
    if (near) {
      lathe(M, flutes, [[1.14, ST], [1.1, ST + 4.2], [0.9, CT - 1.25]], { segs: ns, uvU: 5 });
      lathe(M, plain, [[0.9, CT - 1.25], [0.96, CT - 1.1], [0.97, CT - 1.0], [1.28, CT - 0.62]], { segs: ns }); // necking, echinus
    } else {
      prism(M, plain, ns, 1.14, ST, CT - 1.0, { r1: 0.92, smooth: true });
      prism(M, plain, ns, 0.92, CT - 1.0, CT - 0.62, { r1: 1.25, smooth: true });
    }
    box(M, plain, -1.38, CT - 0.62, -1.38, 1.38, CT, 1.38, { skip: { bottom: false } });           // abacus
  });
  for (const [x, z] of cols) doric(x, z);
  if (!far) for (const [x, z] of antis) doric(x, z);
  if (near) for (const [x, z] of [...cols, ...antis]) M.colBox(x - 1.05, ST, z - 1.05, x + 1.05, CT, z + 1.05, { top: false });

  // ---- the entablature: architrave, frieze (each side's uv starts at a column's centre), cornice, cresting
  const OX = CX + 1.4, OZ = CZ + 1.4; // (the entablature's outer face)
  const sides = [
    // [corner a, corner b (CCW from above, outward), u of corner a from a column centre]
    [[OX, OZ], [OX, -OZ], -OZ - (-CZ)],
    [[OX, -OZ], [-OX, -OZ], 0 - 1.4],
    [[-OX, -OZ], [-OX, OZ], 0 - 1.4],
    [[-OX, OZ], [OX, OZ], 0 - 1.4],
  ];
  for (const [a, b, u0] of sides) {
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const q = (mat, y0, y1, d, uv) => {
      const nx = -(b[1] - a[1]) / L, nz = (b[0] - a[0]) / L; // (outward normal of a CCW-from-above edge, z south)
      // (offset out by d and lengthened by d at both ends: the corners close)
      const tx = (b[0] - a[0]) / L, tz = (b[1] - a[1]) / L;
      const A = [a[0] + (nx - tx) * d, a[1] + (nz - tz) * d], B = [b[0] + (nx + tx) * d, b[1] + (nz + tz) * d];
      M.quad(mat, [A[0], y0, A[1]], [B[0], y0, B[1]], [B[0], y1, B[1]], [A[0], y1, A[1]], uv ? { uv } : {});
    };
    q(plain, CT, EA, 0);
    q(frieze, EA, EF, 0, [[u0, EF - EA], [u0 + L, EF - EA], [u0 + L, 0], [u0, 0]]);
    q(plain, EF, EF + 0.35, 0.15);
    q(plain, EF + 0.35, ET, 0.55);
    if (!far) q(shade, EF + 0.35, EF + 0.35, 0.55);
  }
  // the band's undersides and returns: soffit of the architrave over the peristyle, the cornice's underside
  polyFill(M, shade, rect(-OX, -OZ, OX, OZ), CT, { down: true, holes: [rect(KX0, -KZ, KX1, KZ).reverse()] });
  if (!far) {
    // (the frieze's 0.15 m step and the cornice's 0.4 m overhang, seen from below)
    polyFill(M, shade, rect(-OX - 0.15, -OZ - 0.15, OX + 0.15, OZ + 0.15), EF, { down: true, holes: [rect(-OX, -OZ, OX, OZ).reverse()] });
    polyFill(M, shade, rect(-OX - 0.55, -OZ - 0.55, OX + 0.55, OZ + 0.55), EF + 0.35, { down: true, holes: [rect(-OX - 0.15, -OZ - 0.15, OX + 0.15, OZ + 0.15).reverse()] });
  }
  polyFill(M, marble, rect(-OX - 0.55, -OZ - 0.55, OX + 0.55, OZ + 0.55), ET, { holes: [rect(-AX, -AZ, AX, AZ).reverse()] });
  if (!far) extrude(M, crest, rect(-OX - 0.45, -OZ - 0.45, OX + 0.45, OZ + 0.45), ET, ET + 0.5);
  M.colBox(-OX - 0.55, CT, -OZ - 0.55, OX + 0.55, ET, OZ + 0.55, { topKind: 'roof' });

  // ---- the attic (set back) with its cornice and the parapet's cap
  {
    const ring = rect(-AX, -AZ, AX, AZ);
    // (uv from a column centre per side: the eagles sit over the columns' lines where they can)
    let u = 0;
    for (let i = 0; i < 4; i++) {
      const a = ring[i], b = ring[(i + 1) % 4], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      M.quad(attic, [a[0], ET, a[1]], [b[0], ET, b[1]], [b[0], AT - 0.7, b[1]], [a[0], AT - 0.7, a[1]], { uv: [[u, AT - ET], [u + L, AT - ET], [u + L, 0.7], [u, 0.7]] });
      u += L;
    }
    extrude(M, plain, rect(-AX - 0.45, -AZ - 0.45, AX + 0.45, AZ + 0.45), AT - 0.7, AT, { top: marble });
    if (!far) polyFill(M, shade, rect(-AX - 0.45, -AZ - 0.45, AX + 0.45, AZ + 0.45), AT - 0.7, { down: true, holes: [ring.slice().reverse()] });
    M.colBox(-AX - 0.45, ET, -AZ - 0.45, AX + 0.45, AT, AZ + 0.45, { topKind: 'roof' });
  }

  // ---- the cella: its outer walls (the front open between z -7 and 7 up to the lintel at 19.4), the chamber
  const OPEN = 7.0, LINTEL = 19.4;
  {
    // back and side walls
    M.quad(marble, [KX0, ST, KZ], [KX0, ST, -KZ], [KX0, CT, -KZ], [KX0, CT, KZ], { flip: true });
    M.quad(marble, [KX0, ST, -KZ], [KX1, ST, -KZ], [KX1, CT, -KZ], [KX0, CT, -KZ], { flip: true });
    M.quad(marble, [KX1, ST, KZ], [KX0, ST, KZ], [KX0, CT, KZ], [KX1, CT, KZ], { flip: true });
    // the front: two wall pieces and the lintel band over the opening
    M.quad(marble, [KX1, ST, -KZ], [KX1, ST, -OPEN], [KX1, CT, -OPEN], [KX1, CT, -KZ], { flip: true });
    M.quad(marble, [KX1, ST, OPEN], [KX1, ST, KZ], [KX1, CT, KZ], [KX1, CT, OPEN], { flip: true });
    M.quad(marble, [KX1, LINTEL, -OPEN], [KX1, LINTEL, OPEN], [KX1, CT, OPEN], [KX1, CT, -OPEN], { flip: true });
    M.colQuad('wall', [KX0, ST, KZ], [KX0, ST, -KZ], [KX0, CT, -KZ], [KX0, CT, KZ]);
    M.colQuad('wall', [KX0, ST, -KZ], [KX0, CT, -KZ], [KX1, CT, -KZ], [KX1, ST, -KZ]);
    M.colQuad('wall', [KX1, ST, KZ], [KX1, CT, KZ], [KX0, CT, KZ], [KX0, ST, KZ]);
    M.colQuad('wall', [KX1, ST, -KZ], [KX1, CT, -KZ], [KX1, CT, -OPEN], [KX1, ST, -OPEN]);
    M.colQuad('wall', [KX1, ST, OPEN], [KX1, CT, OPEN], [KX1, CT, KZ], [KX1, ST, KZ]);
  }
  if (far) {
    // (far: the opening as a dark panel)
    M.quad(dim, [KX1 + 0.05, ST, -OPEN], [KX1 + 0.05, ST, OPEN], [KX1 + 0.05, LINTEL, OPEN], [KX1 + 0.05, LINTEL, -OPEN], { flip: true });
  } else {
    // the opening's reveals (the wall is 0.9 m thick) and the lintel's soffit
    const IX = KX1 - 0.9;
    for (const s of [-1, 1]) M.quad(lime, [IX, ST, s * OPEN], [KX1, ST, s * OPEN], [KX1, LINTEL, s * OPEN], [IX, LINTEL, s * OPEN], { flip: s > 0 });
    M.quad(shade, [IX, LINTEL, -OPEN], [KX1, LINTEL, -OPEN], [KX1, LINTEL, OPEN], [IX, LINTEL, OPEN]);
    // the chamber: inner walls (limestone), the floor, the skylit ceiling, the inner face of the front wall
    const iz = KZ - 0.9, ix0 = KX0 + 0.9;
    const wallIn = (p0, p1) => M.quad(lime, [p0[0], ST, p0[1]], [p1[0], ST, p1[1]], [p1[0], 22.6, p1[1]], [p0[0], 22.6, p0[1]], { flip: true });
    wallIn([ix0, -iz], [ix0, iz]);
    wallIn([IX, -iz], [ix0, -iz]);
    wallIn([ix0, iz], [IX, iz]);
    wallIn([IX, -OPEN], [IX, -iz]);
    wallIn([IX, iz], [IX, OPEN]);
    M.quad(lime, [IX, LINTEL, OPEN], [IX, LINTEL, -OPEN], [IX, 22.6, -OPEN], [IX, 22.6, OPEN], { flip: true });
    polyFill(M, floorM, rect(ix0, -iz, KX1, iz), ST);
    polyFill(M, ceil, rect(ix0, -iz, IX, iz), 22.6, { down: true });
    M.colFloor(rect(ix0, -iz, KX1, iz), ST);
    // the inscription over the statue on the back wall
    M.quad(insc, [ix0 + 0.15, 16.8, 4.5], [ix0 + 0.15, 16.8, -4.5], [ix0 + 0.15, 21.3, -4.5], [ix0 + 0.15, 21.3, 4.5], { uv: [[0, 4.5], [9, 4.5], [9, 0], [0, 0]], flip: true });
    // the two rows of four Ionic columns between the central chamber and the side chambers (near only)
    if (near) for (const z of [-9.4, 9.4]) for (let k = 0; k < 4; k++) M.with(() => {
      const x = -7.6 + k * 5.6;
      M.translate(x, 0, z);
      prism(M, lime, 10, 0.75, ST, 20.4, { r1: 0.66, smooth: true });
      box(M, lime, -1.0, 20.4, -0.9, 1.0, 21.1, 0.9);
      M.colBox(-0.75, ST, -0.75, 0.75, 21, 0.75, { top: false });
    });
    // the beams over the columns' rows to the front wall
    if (near) for (const z of [-9.4, 9.4]) box(M, lime, ix0, 21.1, z - 0.9, IX, 22.6, z + 0.9, { skip: { top: true } });
  }

  // ---- Lincoln, seated (5.8 m) on his pedestal (3 m), facing east: the chair with the fasces on its front, the
  // flag draped over its back, the frock coat, the hands on the chair's arms, the bearded head
  if (!far) M.with(() => {
    M.translate(-6.0, ST, 0);
    const s = statueM;
    box(M, s, -3.0, 0, -3.4, 2.6, 0.5, 3.4, { skip: { bottom: true } });                 // the pedestal's plinth
    box(M, s, -2.7, 0.5, -3.1, 2.3, 3.0, 3.1, { skip: { bottom: true } });               // the pedestal
    M.colBox(-3.0, 0, -3.4, 2.6, 3.0, 3.4, { topKind: 'floor' });
    if (!near) { box(M, s, -2.0, 3.0, -2.4, 1.6, 7.6, 2.4); prism(M, s, 6, 0.75, 7.6, 8.8, { r1: 0.5, top: s }); return; }
    M.translate(0, 3.0, 0);
    // (Lincoln at ~4.4 x life: seat 2.0 m, shoulders 4.3, the head's top 5.6)
    // the chair: the seat block, the high back with the flag draped over it, the arms with the fasces at their fronts
    box(M, s, -1.7, 0, -2.15, 1.0, 2.0, 2.15, { skip: { bottom: true } });
    box(M, s, -2.35, 0, -2.15, -1.7, 5.0, 2.15, { skip: { bottom: true } });
    M.with(() => { M.translate(-2.02, 5.0, 0); loft(M, s, [{ c: [0, 0, -2.3], r: [0.42, 0.22] }, { c: [0, 0.08, 0], r: [0.46, 0.25] }, { c: [0, 0, 2.3], r: [0.42, 0.22] }], { segs: 8 }); });
    for (const sd of [-1, 1]) {
      const z0 = sd * 1.45, z1 = sd * 2.15;
      box(M, s, -1.7, 2.0, Math.min(z0, z1), 0.62, 3.15, Math.max(z0, z1), { skip: { bottom: true } });
      M.with(() => { M.translate(0.95, 0, sd * 1.8); prism(M, s, 10, 0.36, 0, 2.85, { smooth: true }); prism(M, s, 10, 0.42, 2.85, 3.22, { r1: 0.36, smooth: true, top: s }); });
    }
    // the legs: thighs forward from the hips, knees apart, the lower legs down to the shoes (the left foot forward)
    for (const sd of [-1, 1]) {
      const z = sd * 0.72, f = sd < 0 ? 0.25 : 0;
      loft(M, s, [{ c: [-1.1, 2.35, z * 0.8], r: [0.7, 0.62] }, { c: [0.0, 2.45, z * 0.95], r: [0.6, 0.56] }, { c: [0.95 + f, 2.35, z * 1.05], r: [0.52, 0.5] }], { segs: 10, side: [0, 0, 1] });
      loft(M, s, [{ c: [1.0 + f, 2.2, z * 1.05], r: [0.5, 0.48] }, { c: [1.05 + f, 1.2, z * 1.05], r: [0.4, 0.38] }, { c: [1.0 + f, 0.3, z * 1.05], r: [0.36, 0.34] }], { segs: 10 });
      box(M, s, 0.8 + f, 0, z * 1.05 - 0.27, 1.75 + f, 0.32, z * 1.05 + 0.27, { skip: { bottom: true } });
    }
    // the frock coat's skirts over the seat's front edge
    M.quad(s, [0.55, 1.75, -1.3], [0.55, 1.75, 1.3], [0.35, 2.45, 1.35], [0.35, 2.45, -1.35], { flip: true });
    // the torso (coat buttoned, the waistcoat), the shoulders
    loft(M, s, [{ c: [-1.15, 2.1, 0], r: [1.0, 1.42] }, { c: [-1.12, 2.9, 0], r: [0.86, 1.3] }, { c: [-1.15, 3.7, 0], r: [0.8, 1.32] }, { c: [-1.2, 4.2, 0], r: [0.7, 1.3] }, { c: [-1.22, 4.45, 0], r: [0.45, 0.75] }, { c: [-1.2, 4.58, 0], r: [0.24, 0.26] }], { segs: 12 });
    // the arms: upper arms down to the elbows, the forearms along the chair's arms, the hands over their fronts
    for (const sd of [-1, 1]) {
      loft(M, s, [{ c: [-1.2, 4.15, sd * 1.12], r: [0.4, 0.38] }, { c: [-1.0, 3.6, sd * 1.5], r: [0.36, 0.34] }, { c: [-0.65, 3.35, sd * 1.7], r: [0.32, 0.32] }], { segs: 8 });
      loft(M, s, [{ c: [-0.75, 3.38, sd * 1.72], r: [0.31, 0.31] }, { c: [0.25, 3.36, sd * 1.78], r: [0.27, 0.27] }, { c: [0.8, 3.32, sd * 1.8], r: [0.25, 0.25] }], { segs: 8 });
      box(M, s, 0.8, 2.95, sd * 1.8 - 0.26, 1.35, 3.45, sd * 1.8 + 0.26);
    }
    // the head: the neck, the bearded jaw, the face (cheekbones, the nose a ridge), the hair
    loft(M, s, [{ c: [-1.12, 4.5, 0], r: [0.3, 0.3] }, { c: [-1.03, 4.68, 0], r: [0.42, 0.37] }, { c: [-1.0, 4.92, 0], r: [0.48, 0.41] }, { c: [-1.02, 5.2, 0], r: [0.5, 0.42] }, { c: [-1.06, 5.48, 0], r: [0.44, 0.4] }, { c: [-1.1, 5.68, 0], r: [0.2, 0.2] }],
      { segs: 12, side: [0, 0, 1], rf: undefined });
    box(M, s, -0.62, 4.98, -0.07, -0.48, 5.2, 0.07);
  });

  // ---- placement data
  const terrace = [[TX0, -TZ], [TX0, TZ], [TX1, TZ], [TX1, -TZ]];
  M.footprint([[TX0, -TZ], [TX0, TZ], [47.5, TZ], [47.5, -TZ]]);
  M.solid(terrace);
  M.solid(rect(35.9, -16, 47.4, 16));
  // (the plaza at the steps' foot: no building stands there; a 43 x 39 m ML footprint in the vector tiles did)
  M.solid(rect(47.4, -22, 82, 22));
  M.proxy(rect(-20.9, -30.7, 20.8, 30.7), AT);
  M.proxy(terrace, T, { roofed: false });
  M.spot('star', [0, AT + 0.2, 0]);
  M.spot('view', [95, 1.7, 0]);
  void mix; void lathe;
}
