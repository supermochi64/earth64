// The Tower of the Juche Idea, Pyongyang (1982), on the east bank of the Taedong facing Kim Il Sung Square: a
// four-sided tapering spire of white granite 150 m tall (25,550 blocks in 70 courses), 14.3 m square at the foot
// and ~6.4 m at the top, the observation gallery round its head (148-152.75 m), and on it a 20 m torch whose flame of
// red glass is lit at night (170 m); a 50 m square podium; in front of it, towards the river, the 30 m bronze group
// of three idealised figures (a worker, a farmer and an intellectual) raising a hammer, a sickle and a writing brush,
// with smaller figure groups to the sides. Dimensions: Wikipedia "Juche Tower" and the OSM building:parts
// (ways 1229704045-79, 257758155-9; the podium way 31647011, turned 13.4 degrees).
import { box, lathe, prism, polyFill, extrude, rect, ngon, stairs, statue } from '../lib/shapes.mjs';
import { Canvas, hex, mix, scale, noise2 } from '../lib/tex.mjs';

const OSM = ["way/31647011", "way/257758155", "way/257758156", "way/257758157", "way/257758158", "way/257758159", "way/1229704042", "way/1229704043", "way/1229704044", "way/1229704045", "way/1229704046", "way/1229704047", "way/1229704048", "way/1229704049", "way/1229704050", "way/1229704051", "way/1229704052", "way/1229704053", "way/1229704054", "way/1229704055", "way/1229704056", "way/1229704057", "way/1229704058", "way/1229704059", "way/1229704060", "way/1229704061", "way/1229704062", "way/1229704063", "way/1229704064", "way/1229704065", "way/1229704066", "way/1229704067", "way/1229704068", "way/1229704069", "way/1229704070", "way/1229704071", "way/1229704072", "way/1229704073", "way/1229704074", "way/1229704075", "way/1229704076", "way/1229704077", "way/1229704078", "way/1229704079"];

export const SPEC = {
  id: 'juche_tower', name: 'Tower of the Juche Idea', wikidata: 'Q484498',
  lat: 39.017639, lon: 125.763594, bearing: 13.4, heightM: 170,
  osm: OSM, refRadius: 150,
  lodM: { near: 90, mid: 300, far: 700 },
  budget: { near: 3200, mid: 1400, far: 500 },
  fit: { maxShiftM: 4, maxTurnDeg: 4 },
};

const GRANITE = hex('#e9e4d8'), JOINT = hex('#b9b2a2'), PODIUM = hex('#cfc8b8'), PAVE = hex('#bdb6a6'), BRONZE = hex('#8a7451');
const GLASS = hex('#33424c'), GOLD = hex('#d9a93a'), RED = hex('#e2301c');
const Y0 = 4.5;                       // the podium's top
const B0 = 7.15, B1 = 3.2, YT = 148;  // the shaft's half width at the foot and at the gallery
const CH = 0.13;                      // corner chamfer (share of the half width)

export function build(M) {
  M.tex('granite', () => {
    // 4.2 m: two courses of white granite blocks, fine grain, the joints a little darker
    const c = new Canvas(32, 32, GRANITE), N = noise2(11);
    c.map((x, y, p) => scale(p, 0.95 + 0.07 * N(x / 3, y / 3)));
    c.ashlar(16, 16, 0.95, { seed: 4, vary: 0.025 });
    c.fmt = 'ci8'; return c;
  });
  M.tex('flame', () => {
    // the torch's flame: white-yellow at its root to deep red at the tips
    const c = new Canvas(16, 32, RED);
    c.map((x, y) => { const t = y / 31; return t > 0.8 ? mix(hex('#ffe27a'), hex('#ff9a2a'), (1 - t) * 5) : mix(hex('#ff9a2a'), RED, (0.8 - t) / 0.8); });
    c.fmt = 'ci4'; return c;
  });
  // (lum: white granite reads white in the sun, like the real tower; the shade keeps the sky's blue-grey)
  const LUM = 1.45;
  const granite = M.far ? M.mat('gran_far', { color: GRANITE, lum: LUM }) : M.mat('granite', { tex: 'granite', texM: [4.2, 4.2], lum: LUM });
  const podium = M.mat('podium', { color: PODIUM, lum: 1.25 });
  const pave = M.mat('pave', { color: PAVE });
  const joint = M.mat('joint', { color: JOINT });
  const glass = M.mat('glass', { color: GLASS });
  const gold = M.mat('gold', { color: GOLD });
  const bronze = M.mat('bronze', { color: BRONZE });
  const flame = M.mat('flame', { tex: 'flame', texM: [1, 14], cms: 2, cmt: 2, emissive: 1, shadow: false, cull: false });

  // ---- the podium: 50 m square, granite faces, wide steps on the river (west) side
  const P = 24.7;
  extrude(M, podium, rect(-P, -P, P, P), -2, Y0);
  polyFill(M, pave, rect(-P, -P, P, P), Y0, { holes: [rect(-B0, -B0, B0, B0).reverse()] });
  if (!M.far) {
    box(M, joint, -P - 0.25, Y0 - 0.5, -P - 0.25, P + 0.25, Y0 + 0.1, P + 0.25, { skip: { bottom: true, top: true } });
    M.with(() => { M.rotateY(90); stairs(M, podium, 0, P, 22, 9, Y0, -Y0 - 0.2, { sides: podium }); });
  }
  M.colPrism(rect(-P, -P, P, P), -2, Y0, { topKind: 'floor' });

  // ---- the shaft: a tapering square with chamfered corners, granite courses
  const ring = (h) => { const c = h * CH; return [[-h + c, -h], [h - c, -h], [h, -h + c], [h, h - c], [h - c, h], [-h + c, h], [-h, h - c], [-h, -h + c]]; };
  const r0 = ring(B0), r1 = ring(B1), Hs = YT - Y0 + 2;
  for (let k = 0; k < 8; k++) {
    const a0 = r0[k], b0 = r0[(k + 1) % 8], a1 = r1[k], b1 = r1[(k + 1) % 8];
    const w0 = Math.hypot(b0[0] - a0[0], b0[1] - a0[1]), w1 = Math.hypot(b1[0] - a1[0], b1[1] - a1[1]);
    // (outward: the ring runs clockwise seen from above with z south, so a -> b then up)
    M.quad(granite, [b0[0], Y0 - 2, b0[1]], [a0[0], Y0 - 2, a0[1]], [a1[0], YT, a1[1]], [b1[0], YT, b1[1]], { uv: [[w0, Hs], [0, Hs], [(w0 - w1) / 2, 0], [(w0 + w1) / 2, 0]] });
  }
  M.colPrism(r0.map(([x, z]) => [x, z]), Y0, YT, { topKind: 'roof' });

  // ---- the gallery: a projecting octagonal crown with a band of windows, a flat roof, the torch on it
  const g = M.near ? 16 : 8;
  prism(M, granite, g, B1 + 1.1, YT, YT + 0.75, { r1: B1 + 1.4, a0: 22.5, bottom: joint });
  prism(M, glass, g, B1 + 1.2, YT + 0.75, YT + 3.75, { r1: B1 + 1.2, a0: 22.5 });
  prism(M, granite, g, B1 + 1.5, YT + 3.75, YT + 4.75, { r1: B1 + 1.3, a0: 22.5, top: pave });
  if (M.near) for (let k = 0; k < 16; k++) M.with(() => {
    M.rotateY(k * 22.5);
    box(M, joint, -0.12, YT + 0.75, B1 + 1.05, 0.12, YT + 3.75, B1 + 1.3);   // the mullions
  });
  const YG = YT + 4.75;
  // the torch: a gilded stand widening into a cup, the red glass flame in three tongues
  lathe(M, gold, [[1.4, YG], [1.0, YG + 1.0], [1.2, YG + 2.4], [3.1, YG + 3.8], [3.4, YG + 4.3], [2.9, YG + 4.4]], { segs: M.near ? 12 : 8 });
  const fl = (r, h, ox, oz, turn) => M.with(() => {
    M.translate(ox, YG + 4.2, oz); M.rotateY(turn);
    lathe(M, flame, [[r * 0.85, 0], [r, h * 0.18], [r * 0.85, h * 0.42], [r * 0.45, h * 0.72], [r * 0.12, h * 0.92], [0, h]], { segs: M.near ? 9 : 6, uvU: 1 });
  });
  fl(2.8, 15.5, 0, 0, 0);
  if (!M.far) { fl(1.5, 10, 1.3, 0.5, 40); fl(1.4, 9, -1.1, -0.7, 120); }
  M.colPrism(ngon(8, B1 + 1.5, 22.5), YT, YG, { topKind: 'floor' });

  // ---- the monument group in front, towards the river (west): three bronze figures raising the three tools
  if (!M.far) M.with(() => {
    M.translate(-P - 26, 0, 0);
    extrude(M, podium, rect(-6, -11, 6, 11), -1, 3.2);
    polyFill(M, pave, rect(-6, -11, 6, 11), 3.2);
    M.colPrism(rect(-6, -11, 6, 11), -1, 3.2, { topKind: 'floor' });
    for (const [z, h, turn] of [[-3.6, 20, -14], [0, 22, 0], [3.6, 20, 14]]) M.with(() => {
      M.translate(0, 3.2, z); M.rotateY(90 + turn);
      statue(M, bronze, h, { pose: 1, segs: M.near ? 8 : 5 });
    });
    // the raised tools meet high above the figures: hammer, sickle and brush (simplified, gilded edges)
    M.with(() => {
      M.translate(0, 3.2 + 22 * 1.02, 0);
      box(M, bronze, -0.5, 0, -0.5, 0.5, 4.5, 0.5);                 // the hammer's handle
      box(M, bronze, -0.8, 4.5, -2.0, 0.8, 6.0, 2.0);               // its head
      M.with(() => { M.translate(0, 0, -2.2); M.rotateY(0); lathe(M, gold, [[2.6, 2.5], [2.9, 4.0], [2.4, 6.2], [0.3, 7.5]], { segs: 6, a0: 200, a1: 340 }); }); // the sickle's arc
      prism(M, bronze, 6, 0.35, 0, 7.5, { r1: 0.18 });              // the brush
    });
    M.solid(rect(-7, -12, 7, 12));
  });
  // two smaller figure groups (10 m) on the podium's flanks, near model only
  if (M.near) for (const z of [-P + 5, P - 5]) M.with(() => {
    M.translate(-P + 6, Y0, z);
    extrude(M, podium, rect(-2.5, -3.5, 2.5, 3.5), 0, 1.6);
    polyFill(M, pave, rect(-2.5, -3.5, 2.5, 3.5), 1.6);
    for (const dz of [-1.4, 0, 1.4]) M.with(() => { M.translate(0, 1.6, dz); M.rotateY(90 + dz * 12); statue(M, bronze, 9, { pose: dz === 0 ? 1 : 0, segs: 6 }); });
    M.colPrism(rect(-2.5, -3.5, 2.5, 3.5), 0, 1.6, { topKind: 'floor' });
  });

  // ---- placement data
  M.footprint(rect(-P, -P, P, P));
  M.solid(rect(-P - 9, -P, P, P));
  M.proxy(rect(-B0, -B0, B0, B0), 170);
  M.proxy(rect(-P, -P, P, P), Y0, { roofed: false });
  M.spot('star', [0, YG + 0.5, B1 + 2.6]);
  M.spot('view', [-140, 2, 60]);
}
