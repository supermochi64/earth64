// The "temple" on Little Saint James, U.S. Virgin Islands (built ~2012-2014, permitted as a music pavilion): a white
// cube on the island's south-west bluff, its walls painted top to bottom in wide vertical blue and white stripes
// (an ablaq-like pattern), a painted false door on the path side and a big glass door to the sea, a white cornice
// with small merlons, a golden dome on a low drum (2013/14 until Hurricane Maria, 2017: modelled as it looked in
// 2015 with the dome) and gilded bird statues on the roof corners; it stands on a two-tier terrace painted with bold
// red-pink geometric shapes on white, flanked by palms. Anchor: the OSM building way 522491437 (9 m).
// Sources (descriptions, no pictures used): Wikipedia "Little Saint James"; press descriptions of the 2015 aerials.
import { box, lathe, dome, prism, polyFill, extrude, rect, ngon, stairs, archWall, archCurve } from '../lib/shapes.mjs';
import { Canvas, hex, mix, scale, noise2 } from '../lib/tex.mjs';

export const SPEC = {
  id: 'lsj_temple', name: 'Little Saint James Temple', wikidata: null,
  lat: 18.298268, lon: -64.828207, bearing: 0, heightM: 16.5,
  osm: ['way/522491437'], refRadius: 60,
  lodM: { near: 70, mid: 200, far: 450 },
  budget: { near: 3400, mid: 1300, far: 400 },
  fit: { maxShiftM: 3, maxTurnDeg: 6 },
};

const WHITE = hex('#f2f0ea'), BLUE = hex('#3d7cc4'), BLUE_D = hex('#2a5d9e'), GOLD = hex('#e0ad38'), GOLD_D = hex('#a87a1c');
const PINK = hex('#d8506a'), STONE = hex('#d8c9ae'), WOOD = hex('#6b4426'), GLASS = hex('#2d4250'), PALM = hex('#4f8a3a'), TRUNK = hex('#8a7356');
const H = 4.8;            // half the cube's side
const Y0 = 1.3;           // the upper terrace's top (the cube stands on it)
const WALL = 9.0;         // wall height above the terrace
const TOP = Y0 + WALL;

export function build(M) {
  // ---- textures (procedural)
  M.tex('stripes', () => {
    // 2.4 m: a white stripe and a blue one, plaster grain, a faint dirt fade at the foot
    const c = new Canvas(32, 32, WHITE), N = noise2(4);
    c.rect(16, 0, 16, 32, BLUE);
    c.map((x, y, p) => scale(p, 0.96 + 0.06 * N(x / 5, y / 7) + (y > 28 ? -0.04 : 0)));
    c.fmt = 'ci8'; return c;
  });
  M.tex('terrace', () => {
    // 4 m: white paving with bold pink triangles and a chevron band (the painted "mosaic")
    const c = new Canvas(32, 32, WHITE);
    c.poly([[0, 0], [16, 0], [8, 10]], PINK); c.poly([[16, 0], [32, 0], [24, 10]], PINK);
    c.poly([[0, 32], [16, 32], [8, 22]], PINK); c.poly([[16, 32], [32, 32], [24, 22]], PINK);
    c.poly([[8, 16], [16, 11], [24, 16], [16, 21]], mix(PINK, hex('#a8243e'), 0.5));
    c.grain(0.05, 3, 9);
    c.fmt = 'ci8'; return c;
  });
  M.tex('door', () => {
    // the painted false door: dark wood double leaves under a round arch, gold studs and frame
    const c = new Canvas(32, 64, BLUE);
    c.arch(3, 29, 63, 18, GOLD);
    c.arch(5, 27, 63, 20, WOOD);
    c.rect(15.5, 14, 1, 50, scale(WOOD, 0.6));
    for (let y = 26; y < 62; y += 6) for (const x of [9, 13, 19, 23]) c.ellipse(x, y, 0.9, 0.9, GOLD);
    c.fmt = 'ci8'; return c;
  });
  M.tex('glassdoor', () => {
    const c = new Canvas(32, 64, BLUE);
    c.arch(3, 29, 63, 18, WHITE);
    c.arch(5, 27, 63, 20, GLASS);
    c.rect(15.5, 14, 1, 50, WHITE); c.rect(5, 40, 22, 1, WHITE);
    c.line(8, 60, 14, 26, 1.2, mix(GLASS, WHITE, 0.35));
    c.fmt = 'ci8'; return c;
  });
  M.tex('blind', () => {
    // a blind arched window (east / west): a white frame, a deep blue niche
    const c = new Canvas(16, 32, BLUE);
    c.arch(2, 14, 31, 8, WHITE); c.arch(4, 12, 31, 9, BLUE_D);
    c.fmt = 'ci4'; return c;
  });
  M.tex('frond', () => {
    // a palm crown seen from the side: drooping fronds on a cut-out card
    const c = new Canvas(32, 16, PALM);
    c.cut(() => true);
    for (let k = 0; k < 9; k++) {
      const a = Math.PI * (k / 8), ex = 16 - Math.cos(a) * 15, ey = 9 - Math.sin(a) * 7 + (k === 0 || k === 8 ? 6 : 0);
      c.line(16, 5, ex, ey, 1.7, scale(PALM, 0.85 + 0.25 * (k % 2)));
    }
    c.fmt = 'ci4'; return c;
  });
  const stripes = M.far ? M.mat('walls_far', { color: mix(WHITE, BLUE, 0.45) }) : M.mat('walls', { tex: 'stripes', texM: [2.4, 2.4] });
  const terrace = M.far ? M.mat('terr_far', { color: mix(WHITE, PINK, 0.25) }) : M.mat('terrace', { tex: 'terrace', texM: [4, 4] });
  const white = M.mat('white', { color: WHITE });
  const stone = M.mat('stone', { color: STONE });
  M.tex('retain', () => { const c = new Canvas(32, 32, STONE), N = noise2(21); c.map((x, y, p) => scale(p, 0.92 + 0.12 * N(x / 4, y / 4))); c.ashlar(8, 12, 0.86, { seed: 6, vary: 0.07 }); c.fmt = 'ci8'; return c; });
  const retain = M.far ? stone : M.mat('retain', { tex: 'retain', texM: [3, 3] });
  const gold = M.mat('gold', { color: GOLD });
  const goldD = M.mat('goldD', { color: GOLD_D });
  const door = M.mat('door', { tex: 'door', texM: [2.6, 5.2], cms: 2, cmt: 2 });
  const gdoor = M.mat('gdoor', { tex: 'glassdoor', texM: [2.6, 5.2], cms: 2, cmt: 2 });
  const blind = M.mat('blind', { tex: 'blind', texM: [1.3, 2.6], cms: 2, cmt: 2 });
  const blue = M.mat('blue', { color: BLUE_D });
  const frond = M.mat('frond', { tex: 'frond', texM: [6, 3], cms: 2, cmt: 2, layer: 'alpha', cull: false, shadow: false });
  const trunk = M.mat('trunk', { color: TRUNK });

  // ---- the two-tier terrace (lower 26 m, upper 19 m), steps down to the path on the north side
  const T1 = 13, T2 = 9.5;
  // (the bluff falls away to the north: the lower tier is a retaining wall of dressed stone reaching well down)
  extrude(M, retain, rect(-T1, -T1, T1, T1), -16, 0.65);
  polyFill(M, terrace, rect(-T1, -T1, T1, T1), 0.65, { holes: [rect(-T2, -T2, T2, T2).reverse()] });
  extrude(M, white, rect(-T2, -T2, T2, T2), 0.65, Y0);
  polyFill(M, terrace, rect(-T2, -T2, T2, T2), Y0, { holes: [rect(-H, -H, H, H).reverse()] });
  if (!M.far) {
    // a low white parapet round the lower tier, with a gap for the steps
    for (const [x0, z0, x1, z1] of [[-T1, -T1, -2.2, -T1 + 0.35], [2.2, -T1, T1, -T1 + 0.35], [-T1, T1 - 0.35, T1, T1], [-T1, -T1, -T1 + 0.35, T1], [T1 - 0.35, -T1, T1, T1]])
      box(M, white, x0, 0.65, z0, x1, 1.45, z1, { skip: { bottom: true } });
    // the steps: path -> lower tier (north), lower -> upper tier
    stairs(M, stone, 0, -T1 - 14, 4.6, 14, -7.4, 8.05, { sides: retain });   // (a long flight down the bluff to the path)
    stairs(M, white, 0, -T2 - 1.4, 4.2, 1.4, 0.65, Y0 - 0.65, { sides: white });
  }
  M.colPrism(rect(-T1, -T1, T1, T1), -16, 0.65, { topKind: 'floor' });
  M.colPrism(rect(-T2, -T2, T2, T2), 0.65, Y0, { topKind: 'floor' });

  // ---- the cube: striped walls, a plinth, the cornice and merlons
  // (near: the north face has the real doorway of the Earth 64 temple easter egg -- base/src/earth64/e64_temple.c: a
  // grand arched double door (shut, painted leaves 0.3 m in: walking into them is the way in) up three steps
  // on a landing, in a carved frame: a stepped stone-and-gold archivolt, a keystone, two pilasters with gilded
  // capitals carrying a frieze; a vestibule DW deep behind it. The other LODs keep a painted door of the same size.)
  const DW = 3.0, DOOR_W = 3.6, DOOR_SPRING = 5.0, HW = DOOR_W / 2;
  const LEAF_IN = 0.3;                        // the shut leaves' plane, in from the facade (e64_temple.c DOOR_RECESS)
  const DEEP = 2.5;                           // the way in past the vestibule's dark end (collision: e64_temple.c DOOR_DEEP)
  const LAND = 0.45, YT = Y0 + LAND;          // the landing's (and the threshold's) height
  const LAND_D = 1.5, STEP_RUN = 1.35;        // the landing's depth in front of the facade, the steps' run
  const PIL0 = HW + 0.95, PIL1 = HW + 1.5;    // the pilasters' inner / outer edge (x)
  const FRIEZE0 = YT + DOOR_SPRING + HW + 0.95, FRIEZE1 = FRIEZE0 + 0.5;
  const LAND_W = 2 * PIL1 + 0.5;
  if (M.near) {
    // west, south, east faces (the stripes' u runs on round the cube as extrude's would), the north face with the arch
    const ring = rect(-H, -H, H, H);
    for (let i = 0, u = 0; i < 3; i++) {
      const a = ring[i], b = ring[i + 1], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      M.quad(stripes, [a[0], Y0, a[1]], [b[0], Y0, b[1]], [b[0], TOP, b[1]], [a[0], TOP, a[1]], { uv: [[u, WALL], [u + l, WALL], [u + l, 0], [u, 0]] });
      u += l;
    }
    const shade = M.mat('vestibule', { color: scale(mix(WHITE, BLUE, 0.3), 0.72) });
    const LIT = scale(mix(WHITE, BLUE, 0.3), 0.72), GLOOM = scale(LIT, 0.14);   // (the way in darkens towards its end)
    const dark = M.mat('doorway', { color: hex('#0c0a10'), shadow: false });
    const carve = M.mat('carve', { color: hex('#e6dcc6') });
    const opening = { x: 0, w: DOOR_W, y: YT, h: DOOR_SPRING, rise: HW };
    // a ring path round the opening, r out from its edge: up the left jamb, over the arch, down the right one
    const path = (r) => [[-HW - r, YT], ...archCurve({ x: 0, w: DOOR_W + 2 * r, y: YT, h: DOOR_SPRING, rise: HW + r }, 12), [HW + r, YT]];
    // a raised band between r0 and r1, its face z out from the wall; its edges back to the wall
    const band = (mat, r0, r1, z, edge = mat) => {
      const A = path(r0), B = path(r1);
      for (let k = 0; k + 1 < A.length; k++) {
        const a = A[k], b = A[k + 1], c = B[k + 1], d = B[k];
        M.quad(mat, [a[0], a[1], z], [d[0], d[1], z], [c[0], c[1], z], [b[0], b[1], z], { flip: true });
        M.quad(edge, [d[0], d[1], z], [d[0], d[1], 0], [c[0], c[1], 0], [c[0], c[1], z], { flip: true });
        M.quad(edge, [b[0], b[1], z], [b[0], b[1], 0], [a[0], a[1], 0], [a[0], a[1], z], { flip: true });
      }
    };
    M.with(() => {
      M.translate(0, 0, -H); M.rotateY(180);
      archWall(M, stripes, -H, H, Y0, TOP, DW, [opening], { soffit: shade, back: false, sides: false, segs: 12 });
      // (archWall's soffit faces into the wall in this turned frame: the vestibule's jambs and vault, facing in)
      const soff = path(0);
      for (let k = 0, u = 0; k + 1 < soff.length; k++) {
        const a = soff[k], b = soff[k + 1], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
        M.quad(shade, [a[0], a[1], -DW], [b[0], b[1], -DW], [b[0], b[1], 0], [a[0], a[1], 0], { uv: [[u, DW], [u + l, DW], [u + l, 0], [u, 0]], c: [GLOOM, GLOOM, LIT, LIT] });
        u += l;
      }
      // the far end of the vestibule: darkness (the stair down), the floor of it
      const curve = archCurve(opening, 12);
      for (let k = 0; k + 1 < curve.length; k++) {
        const a = curve[k], b = curve[k + 1];
        M.quad(dark, [a[0], YT, -DW], [b[0], YT, -DW], [b[0], b[1], -DW], [a[0], a[1], -DW]);
      }
      M.quad(stone, [-HW, YT + 0.01, 0], [HW, YT + 0.01, 0], [HW, YT + 0.01, -DW], [-HW, YT + 0.01, -DW], { uv: [[0, 0], [DOOR_W, 0], [DOOR_W, DW], [0, DW]], c: [STONE, STONE, scale(STONE, 0.16), scale(STONE, 0.16)] });
      // (the leaves themselves are objects: base/tools/temple/door.mjs, two bronze leaves LEAF_IN back from the facade
      // that slide apart into pockets in the wall -- e64_temple.c. Behind the far end's darkness the way in goes on,
      // DEEP more (collision only): Mario walks into the dark and is gone)
      // the archivolt, stepping out: a gilded inner moulding, a broad carved stone band, a gilded outer bead
      band(gold, 0, 0.16, 0.12, goldD);
      band(carve, 0.16, 0.66, 0.22);
      band(gold, 0.66, 0.8, 0.3, goldD);
      // the keystone (dark gold, a light face) breaking into the frieze
      const ky = YT + DOOR_SPRING + HW;
      box(M, goldD, -0.34, ky - 0.05, 0, 0.34, FRIEZE0 + 0.15, 0.36, { skip: { bottom: false } });
      box(M, gold, -0.24, ky + 0.15, 0.36, 0.24, FRIEZE0 + 0.02, 0.4, { skip: { bottom: true, n: true } });
      // the pilasters: a base, a fluted shaft (gold fillets), a gilded capital; the frieze across them
      for (const sx of [-1, 1]) {
        const x0 = Math.min(sx * PIL0, sx * PIL1), x1 = Math.max(sx * PIL0, sx * PIL1);
        box(M, carve, x0 - 0.08, YT, 0, x1 + 0.08, YT + 0.55, 0.32, { skip: { bottom: true, n: true } });
        box(M, white, x0, YT + 0.55, 0, x1, FRIEZE0 - 0.4, 0.24, { skip: { bottom: true, top: true, n: true } });
        for (const f of [0.3, 0.7]) {
          const fx = x0 + (x1 - x0) * f;
          M.quad(gold, [fx - 0.035, YT + 0.75, 0.245], [fx + 0.035, YT + 0.75, 0.245], [fx + 0.035, FRIEZE0 - 0.6, 0.245], [fx - 0.035, FRIEZE0 - 0.6, 0.245]);
        }
        box(M, gold, x0 - 0.1, FRIEZE0 - 0.4, 0, x1 + 0.1, FRIEZE0, 0.34, { skip: { n: true } });
        // a gilded rosette in the spandrel between the arch and the pilaster
        M.with(() => {
          M.translate(sx * (HW + 0.95) * 0.86, YT + DOOR_SPRING + HW * 0.55, 0.06);
          const n = 8;
          for (let k = 0; k < n; k++) {
            const a0 = (k / n) * Math.PI * 2, a1 = ((k + 1) / n) * Math.PI * 2, r = k % 2 ? 0.3 : 0.38;
            M.tri(gold, { p: [0, 0, 0.08] }, { p: [Math.cos(a0) * r, Math.sin(a0) * r, 0] }, { p: [Math.cos(a1) * r, Math.sin(a1) * r, 0] });
          }
        });
      }
      box(M, carve, -PIL1 - 0.2, FRIEZE0, 0, PIL1 + 0.2, FRIEZE1, 0.36, { skip: { n: true } });
      box(M, gold, -PIL1 - 0.28, FRIEZE1 - 0.12, 0, PIL1 + 0.28, FRIEZE1, 0.42, { skip: { n: true } });
    });
    // the landing and three steps up to it (white marble), an urn on a pedestal at each front corner
    box(M, white, -LAND_W / 2, Y0, -H - LAND_D, LAND_W / 2, YT, -H, { skip: { bottom: true, s: true } });
    stairs(M, white, 0, -H - LAND_D - STEP_RUN, LAND_W - 0.8, STEP_RUN, Y0, LAND, { sides: white });
    for (const sx of [-1, 1]) M.with(() => {
      M.translate(sx * (LAND_W / 2 - 0.35), YT, -H - LAND_D + 0.35);
      box(M, white, -0.28, 0, -0.28, 0.28, 0.75, 0.28, { skip: { bottom: true } });
      lathe(M, gold, [[0.12, 0.75], [0.3, 0.95], [0.32, 1.2], [0.2, 1.4], [0.3, 1.5], [0.05, 1.55]], { segs: 8 });
    });
    // the plinth round the foot, open at the landing
    for (const [x0, z0, x1, z1] of [[-H - 0.12, -H - 0.12, -LAND_W / 2, -H], [LAND_W / 2, -H - 0.12, H + 0.12, -H], [-H - 0.12, H, H + 0.12, H + 0.12], [-H - 0.12, -H, -H, H], [H, -H, H + 0.12, H]])
      box(M, white, x0, Y0, z0, x1, Y0 + 0.45, z1, { skip: { bottom: true } });
    M.spot('door', [0, YT, -H]);
    M.spot('door_out', [0, YT, -H - 1]);
    // (collision: the landing, the vestibule's floor, the pilasters; stairs() made the steps' ramp)
    M.colBox(-LAND_W / 2, Y0, -H - LAND_D, LAND_W / 2, YT, -H, { topKind: 'floor' });
    M.colBox(-HW, Y0, -H, HW, YT, -H + DW + DEEP, { topKind: 'floor' });
    for (const sx of [-1, 1]) M.colBox(Math.min(sx * (PIL0 - 0.1), sx * (PIL1 + 0.1)), YT, -H - 0.34, Math.max(sx * (PIL0 - 0.1), sx * (PIL1 + 0.1)), FRIEZE1, -H, { topKind: 'roof' });
  } else {
    extrude(M, stripes, rect(-H, -H, H, H), Y0, TOP);
    box(M, white, -H - 0.12, Y0, -H - 0.12, H + 0.12, Y0 + 0.45, H + 0.12, { skip: { bottom: true } });
  }
  box(M, white, -H - 0.3, TOP - 0.1, -H - 0.3, H + 0.3, TOP + 0.55, H + 0.3, { skip: { bottom: false } });
  polyFill(M, white, rect(-H, -H, H, H), TOP + 0.55);
  if (!M.far) {
    // the merlons: small stepped blocks along the cornice, gold-capped
    const n = M.near ? 9 : 5;
    for (let s = 0; s < 4; s++) M.with(() => {
      M.rotateY(s * 90);
      for (let k = 0; k < n; k++) {
        const x = -H + (2 * H * (k + 0.5)) / n, w = M.near ? 0.32 : 0.45;
        box(M, white, x - w, TOP + 0.55, -H - 0.3, x + w, TOP + 1.25, -H + 0.15, { skip: { bottom: true } });
        if (M.near) box(M, gold, x - w * 0.55, TOP + 1.25, -H - 0.22, x + w * 0.55, TOP + 1.45, -H + 0.07, { skip: { bottom: true } });
      }
    });
  }
  // doors and windows (a hair in front of the wall): false door north, glass door south (to the sea), blind arches
  if (!M.far) {
    const d = 0.03, dw = 1.3, dh = 5.2, DWm = HW + 0.8, DHm = DOOR_SPRING + HW + 0.8;
    if (!M.near) M.quad(door, [DWm, YT, -H - d], [-DWm, YT, -H - d], [-DWm, YT + DHm, -H - d], [DWm, YT + DHm, -H - d], { uv: [[0, 64], [32, 64], [32, 0], [0, 0]].map(([u, v]) => [u * 2.6 / 32, v * 5.2 / 64]) });
    M.quad(gdoor, [-dw, Y0 + 0.45, H + d], [dw, Y0 + 0.45, H + d], [dw, Y0 + 0.45 + dh, H + d], [-dw, Y0 + 0.45 + dh, H + d], { uv: [[0, 64], [32, 64], [32, 0], [0, 0]].map(([u, v]) => [u * 2.6 / 32, v * 5.2 / 64]) });
    for (const sx of [-1, 1]) for (const z of [-2.2, 2.2]) {
      const x = sx * (H + d), y = Y0 + 3.2;
      const a = [x, y, z - 0.65 * sx], b = [x, y, z + 0.65 * sx];
      M.quad(blind, a, b, [b[0], y + 2.6, b[2]], [a[0], y + 2.6, a[2]], { uv: [[0, 2.6], [1.3, 2.6], [1.3, 0], [0, 0]] });
    }
  }
  // (the doorway is a notch in the cube's collision; the wall over the arch closes it above)
  const NOTCH = M.near ? DW + DEEP : DW;
  M.colPrism([[-H, -H], [-H, H], [H, H], [H, -H], [HW, -H], [HW, -H + NOTCH], [-HW, -H + NOTCH], [-HW, -H]], Y0, TOP + 0.55, { topKind: 'roof' });
  M.colBox(-HW, YT + DOOR_SPRING + HW, -H, HW, TOP + 0.55, -H + NOTCH, { topKind: 'roof' });

  // ---- the drum and the golden dome, the finial
  const segs = M.near ? 20 : M.mid ? 12 : 8, RD = 3.0, YD = TOP + 0.55;
  prism(M, white, segs, RD + 0.15, YD, YD + 0.5, { r1: RD + 0.15 });
  prism(M, blue, segs, RD, YD + 0.5, YD + 1.4, { r1: RD });
  prism(M, gold, segs, RD + 0.2, YD + 1.4, YD + 1.65, { r1: RD + 0.2 });
  dome(M, gold, RD, RD * 1.05, YD + 1.65, { segs, rings: M.near ? 8 : 4 });
  if (!M.far) {
    lathe(M, goldD, [[0.32, YD + 1.65 + RD * 1.05 - 0.05], [0.18, YD + 4.95], [0.3, YD + 5.15], [0.05, YD + 5.6]], { segs: 6 });
  }
  M.colPrism(ngon(10, RD), YD, YD + 1.65 + RD * 0.7, { topKind: 'roof' });

  // ---- gilded birds on the four roof corners, two more on pedestals at the foot of the steps
  if (!M.far) {
    const bird = (x, y, z, turn, s = 1) => M.with(() => {
      M.translate(x, y, z); M.rotateY(turn); M.scale(s, s, s);
      box(M, white, -0.35, 0, -0.35, 0.35, 0.3, 0.35, { skip: { bottom: true } });
      dome(M, gold, 0.32, 0.5, 0.3, { segs: 6, rings: 3, base: 0.25 });            // the body
      prism(M, gold, 5, 0.15, 0.85, 1.25, { r1: 0.1 });                             // the neck
      dome(M, gold, 0.17, 0.2, 1.25, { segs: 6, rings: 2 });                        // the head
      M.tri(goldD, { p: [0, 1.35, -0.12] }, { p: [0.05, 1.3, -0.4] }, { p: [-0.05, 1.3, -0.4] });        // the beak
      for (const sx of [-1, 1]) M.quad(gold, [sx * 0.25, 0.45, 0.25], [sx * 0.25, 0.75, -0.25], [sx * 0.85, 1.05, -0.05], [sx * 0.75, 0.6, 0.4], { flip: sx < 0 });   // the wings
    });
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) bird(sx * (H - 0.3), TOP + 0.55, sz * (H - 0.3), sx * sz < 0 ? 45 : -45 + (sz > 0 ? 180 : 0), 1.25);
    for (const sx of [-1, 1]) M.with(() => {
      box(M, white, sx * 3.4 - 0.5, 0.65, -T1 + 0.6, sx * 3.4 + 0.5, 1.9, -T1 + 1.6, { skip: { bottom: true } });
      bird(sx * 3.4, 1.9, -T1 + 1.1, 180, 1.1);
    });
  }

  // ---- palms round the terrace (trunk + crossed frond cards; near / mid)
  if (!M.far) {
    const palms = [[-T1 - 2.5, -T1 + 3, 8.5], [T1 + 2.2, -T1 + 2, 9.5], [-T1 - 1.8, T1 - 4, 7.8], [T1 + 2.8, T1 - 3, 8.8], [-T1 + 4, -T1 - 3.2, 9.2], [T1 - 3.5, -T1 - 3.5, 8.2]];
    for (const [x, z, h] of palms) M.with(() => {
      M.translate(x, 0, z);
      prism(M, trunk, M.near ? 6 : 4, 0.22, -0.5, h, { r1: 0.15 });
      const crowns = M.near ? 3 : 2;
      for (let k = 0; k < crowns; k++) M.with(() => {
        M.translate(0, h - 1.2, 0); M.rotateY((k * 180) / crowns + x * 7);
        M.quad(frond, [-3.2, 0, 0], [3.2, 0, 0], [3.2, 3.0, 0], [-3.2, 3.0, 0], { uv: [[0, 3], [6, 3], [6, 0], [0, 0]] });
      });
    });
  }

  // ---- placement data
  M.footprint(rect(-H, -H, H, H));
  M.solid(rect(-T1 - 3, -T1 - 4, T1 + 3, T1 + 1));
  M.proxy(rect(-H, -H, H, H), TOP + 4);
  M.spot('star', [0, YD + 1.65 + RD * 1.05 + 1.4, 0]);
  M.spot('view', [9, 3, -34]);
}
