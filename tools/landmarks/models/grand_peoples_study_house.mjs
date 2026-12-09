// The Grand People's Study House, Pyongyang (1982): the national library on the west side of Kim Il Sung Square, a
// hall of white stone ~190 x 150 m in ten storeys up to ~64 m, built in the traditional Korean manner -- its 34 hipped
// roofs of green-blue glazed tiles with upturned corners rise in tiers over the wings and the tall central hall (two
// tiers), above white walls with tall window bands and pillars. The massing (wall blocks and the roofs on them,
// with their heights) comes from the OSM building:parts (way 594224301 and its 36 parts), each hipped roof modelled
// as a curved Korean roof on the part's oriented rectangle. Sources: Wikipedia, OSM.
import { box, extrude, polyFill, rect } from '../lib/shapes.mjs';
import { curvedHipRoof } from '../lib/asia.mjs';
import { Canvas, hex, mix, scale, noise2 } from '../lib/tex.mjs';

const D = {"main": [[-71.95, -7.14], [-53.66, -2.81], [-50.59, -15.61], [-52.97, -16.17], [-51.51, -22.23], [-57.2, -23.58], [-51.87, -45.74], [-46.18, -44.39], [-44.94, -49.59], [-17.63, -43.11], [-19.14, -36.83], [-2.32, -32.84], [-0.64, -39.82], [7.7, -37.84], [8.98, -43.18], [52.66, -32.81], [51.38, -27.47], [57.09, -26.12], [55.42, -19.16], [77.05, -14.03], [78.66, -20.69], [108.86, -13.53], [107.69, -8.66], [111.65, -7.72], [106.32, 14.45], [102.36, 13.51], [101.11, 18.69], [92.04, 16.54], [87.86, 33.9], [89.86, 34.38], [85.03, 54.46], [81.38, 69.65], [79.38, 69.18], [74.72, 88.52], [85.23, 91.01], [83.91, 96.52], [88.23, 97.55], [82.89, 119.71], [78.57, 118.7], [77.48, 123.24], [47.3, 116.08], [48.7, 110.25], [26.62, 105.01], [24.91, 112.14], [18.21, 110.56], [16.94, 115.83], [-26.74, 105.48], [-25.48, 100.19], [-32.83, 98.45], [-31.12, 91.33], [-49.25, 87.03], [-50.78, 93.35], [-78.1, 86.87], [-76.75, 81.28], [-83.36, 79.72], [-78.12, 57.95], [-71.52, 59.51], [-70.06, 53.46], [-67.36, 54.1], [-64.32, 41.47], [-82.6, 37.14]], "walls": [{"r": [[14.47, 75.23], [31.94, 2.59], [32.51, 0.22], [56.39, 5.89], [54.37, 14.25], [52.98, 20.02], [41.12, 69.34], [39.73, 75.1], [37.81, 83.09], [13.93, 77.42]], "h": 38}, {"r": [[-68.67, 78.6], [-62.18, 80.14], [63.91, 110.04], [74.03, 67.9], [74.79, 64.74], [79.07, 65.76], [86.11, 36.48], [81.65, 35.43], [82.34, 32.6], [91.72, -6.42], [-33.87, -36.21], [-40.67, -37.83], [-46.26, -14.58], [-50.27, 2.09], [-59.06, 38.64], [-67.63, 74.29]], "h": 24}, {"r": [[43.1, -9.2], [41.93, -4.33], [4.09, -13.35], [5.23, -18.08], [-2.6, -19.95], [1.44, -36.66], [9.31, -34.79], [10.37, -39.13], [48.21, -30.11], [47.19, -25.9], [54.33, -24.19], [50.29, -7.48]], "h": 24}, {"r": [[15.86, 107.4], [14.69, 112.26], [-23.15, 103.24], [-22.01, 98.51], [-29.84, 96.65], [-25.8, 79.94], [-17.92, 81.81], [-16.87, 77.47], [20.96, 86.49], [19.94, 90.7], [27.1, 92.41], [23.06, 109.11]], "h": 24}, {"r": [[78.4, 98.7], [83.11, 99.82], [84.99, 100.27], [81.15, 116.24], [79.27, 115.8], [74.52, 114.67], [73.09, 120.62], [51.65, 115.54], [58.29, 87.91], [62.64, 88.94], [73.97, 91.63], [79.78, 93.01]], "h": 24}, {"r": [[102.43, -6.67], [106.95, -5.59], [109.03, -5.1], [105.18, 10.88], [103.11, 10.39], [98.55, 9.31], [97.12, 15.25], [92.6, 14.18], [81.27, 11.5], [75.68, 10.17], [82.33, -17.45], [103.8, -12.36]], "h": 24}, {"r": [[-48.09, -23.91], [-50.95, -24.6], [-54.7, -25.48], [-50.86, -41.46], [-47.1, -40.57], [-44.26, -39.89], [-42.82, -45.87], [-21.35, -40.79], [-28, -13.17], [-49.45, -18.25]], "h": 24}, {"r": [[-73.06, 79.11], [-76.06, 78.41], [-79.75, 77.53], [-75.91, 61.55], [-72.22, 62.42], [-69.38, 63.1], [-68.68, 60.18], [-67.92, 57.03], [-46.36, 62.13], [-50.32, 78.62], [-52.17, 86.33], [-53, 89.76], [-74.4, 84.68], [-73.75, 81.99]], "h": 24}, {"r": [[-77.78, 34.2], [-68.99, -2.35], [-54.6, 1.06], [-50.27, 2.09], [-38.32, 4.92], [-47.11, 41.47], [-59.06, 38.64], [-63.39, 37.62]], "h": 24}, {"r": [[-29.22, 64.86], [-26.06, 51.74], [-14.98, 5.7], [-11.74, -7.77], [31.94, 2.59], [32.51, 0.22], [56.39, 5.89], [54.37, 14.25], [52.98, 20.02], [41.12, 69.34], [39.73, 75.1], [37.81, 83.09], [13.93, 77.42], [14.47, 75.23]], "h": 31}, {"r": [[-35.19, 49.58], [-24.11, 3.54], [-19.17, 4.72], [-14.98, 5.7], [-1.17, 8.99], [0.91, 9.47], [-10.17, 55.51], [-12.25, 55.02], [-26.06, 51.74], [-30.24, 50.75]], "h": 39}, {"r": [[10.66, 62.11], [22.53, 12.8], [52.98, 20.02], [59.74, 21.62], [47.87, 70.93], [41.12, 69.34], [17.31, 63.68]], "h": 48}], "roofs": [{"o": [-54.36, 20.15, 55.76, 4.7, 103.52], "y0": 24, "h": 1, "k": "skillion"}, {"o": [30.05, -21.03, 58.34, 4.03, -166.66], "y0": 24, "h": 1, "k": "skillion"}, {"o": [2.09, 95.12, 59.49, 3.98, -166.66], "y0": 24, "h": 1, "k": "skillion"}, {"o": [77.81, 50.77, 45.49, 5.83, -76.48], "y0": 24, "h": 1, "k": "skillion"}, {"o": [75.75, 49.67, 18.16, 10.14, -76.49], "y0": 24, "h": 3, "k": "gabled"}, {"o": [25.63, -22.2, 29.71, 11.08, -166.66], "y0": 24, "h": 9, "k": "hipped"}, {"o": [-1.37, 94.53, 29.71, 11.08, 13.35], "y0": 24, "h": 9, "k": "hipped"}, {"o": [27.02, -22.2, 22.49, 16.25, 13.36], "y0": 24, "h": 10, "k": "hipped"}, {"o": [-1.1, 94.86, 22.5, 16.25, -166.67], "y0": 24, "h": 10, "k": "hipped"}, {"o": [75.97, 106.36, 11.43, 9.86, -76.48], "y0": 24, "h": 4, "k": "hipped"}, {"o": [99.4, 1.09, 11.43, 9.86, -76.48], "y0": 24, "h": 4, "k": "hipped"}, {"o": [89.89, -1.0, 16.62, 15.52, -76.49], "y0": 24, "h": 7, "k": "hipped"}, {"o": [66.26, 103.54, 16.61, 15.52, 103.47], "y0": 24, "h": 7, "k": "hipped"}, {"o": [-44.94, -32.39, 11.43, 9.87, 103.51], "y0": 24, "h": 4, "k": "hipped"}, {"o": [-70.68, 71.22, 11.21, 10.37, 103.42], "y0": 24, "h": 4, "k": "hipped"}, {"o": [-60.42, 73.4, 17.22, 14.05, 103.5], "y0": 24, "h": 7, "k": "hipped"}, {"o": [-35.3, -29.64, 17.23, 14.03, 103.52], "y0": 24, "h": 7, "k": "hipped"}, {"o": [-58.05, 19.56, 22.84, 19.76, 103.52], "y0": 24, "h": 10, "k": "hipped"}, {"o": [-15.65, 29.66, 40.79, 9.25, 103.53], "y0": 31, "h": 9, "k": "hipped"}, {"o": [18.64, 2.4, 26.26, 6.33, -166.66], "y0": 31, "h": 7, "k": "skillion"}, {"o": [2.02, 69.21, 26.64, 6.36, 13.36], "y0": 31, "h": 7, "k": "skillion"}, {"o": [-18.52, 29.03, 28.69, 15.92, -76.05], "y0": 39, "h": 11, "k": "hipped"}, {"o": [35.15, 41.65, 45.72, 18.28, 103.53], "y0": 38, "h": 10, "k": "hipped"}, {"o": [35.2, 41.87, 31.38, 25.12, 103.52], "y0": 48, "h": 12, "k": "hipped"}], "osm": ["way/594224301", "way/594224302", "way/594224303", "way/594224304", "way/594224305", "way/594224306", "way/594224307", "way/594224308", "way/594224311", "way/594224313", "way/594224314", "way/594224315", "way/594224316", "way/594224318", "way/594224319", "way/594224320", "way/594224321", "way/594224322", "way/594224323", "way/594224324", "way/594224325", "way/594224326", "way/594224327", "way/594224328", "way/594224329", "way/594224330", "way/594224331", "way/594224332", "way/594224333", "way/594224334", "way/594224335", "way/594224336", "way/594224337", "way/594224338", "way/594224339", "way/594224340", "way/594224342"]};

export const SPEC = {
  id: 'grand_peoples_study_house', name: "Grand People's Study House", wikidata: 'Q482633',
  lat: 39.0206, lon: 125.7491, bearing: 0, heightM: 60,
  osm: D.osm, refRadius: 200,
  lodM: { near: 120, mid: 320, far: 750 },
  budget: { near: 6700, mid: 2200, far: 1000 },  // (the hipped roofs' eaves and brackets: measured 6635 / 2196 / 970)
  fit: { maxShiftM: 4, maxTurnDeg: 3 },
};

const WALL = hex('#ece6d8'), PIER = hex('#f6f2e8'), WIN = hex('#55666e'), TILE = hex('#2f9a8c'), TILE_D = hex('#1e6f66'), RIDGE = hex('#b8d8d0');
const UNDER = hex('#6f3a2a'), BRACKET = hex('#3f7f6a'), PAVE = hex('#c9c2b2');

// rings in the winding extrude / colPrism expect (that of rect())
const area = (r) => r.reduce((a, p, i) => { const q = r[(i + 1) % r.length]; return a + p[0] * q[1] - q[0] * p[1]; }, 0);
const REF = Math.sign(area(rect(0, 0, 1, 1)));
const fix = (r) => (Math.sign(area(r)) === REF ? r : r.slice().reverse());
D.main = fix(D.main);
for (const w of D.walls) w.r = fix(w.r);

export function build(M) {
  M.tex('facade', () => {
    // 6 m x 8 m: white stone piers, tall dark window bands with a mullion, a spandrel line per storey
    const c = new Canvas(32, 32, WALL), N = noise2(7);
    c.map((x, y, p) => scale(p, 0.97 + 0.05 * N(x / 4, y / 4)));
    // (white stone dominates: two narrow tall windows per bay, a fluted pier between bays)
    for (const x of [8, 20]) { c.rect(x, 4, 4, 24, WIN); c.rect(x, 4, 4, 1, scale(WIN, 1.6)); c.rect(x - 1, 28, 6, 1, PIER); }
    c.rect(0, 0, 3, 32, PIER).rect(29, 0, 3, 32, PIER).rect(1.5, 0, 0.6, 32, scale(WALL, 0.88));
    c.rect(0, 30, 32, 2, scale(WALL, 0.9));
    c.fmt = 'ci8'; return c;
  });
  M.tex('tiles', () => {
    // glazed barrel tiles: rolls every 4 px, a slight course shade
    const c = new Canvas(16, 32, TILE);
    c.map((x, y) => { const u = x % 4, r = u === 1 ? 1.14 : u === 2 ? 1.05 : u === 3 ? 0.8 : 0.92; return scale(mix(TILE, TILE_D, (y % 8) / 18), r); });
    c.fmt = 'ci4'; return c;
  });
  M.tex('eaves', () => {
    // the painted underside of the eaves: dancheong-like brackets in green, red and white
    const c = new Canvas(32, 16, BRACKET);
    for (let k = 0; k < 4; k++) { const x = k * 8; c.rect(x + 1, 2, 6, 4, UNDER).rect(x + 2, 7, 4, 3, hex('#e8e2d2')).rect(x + 3, 11, 2, 5, UNDER); }
    c.fmt = 'ci4'; return c;
  });
  const facade = M.far ? M.mat('fac_far', { color: mix(WALL, WIN, 0.3) }) : M.mat('facade', { tex: 'facade', texM: [6, 8] });
  const plain = M.mat('plain', { color: WALL });
  const tiles = M.far ? M.mat('tile_far', { color: TILE }) : M.mat('tiles', { tex: 'tiles', texM: [1.6, 3.2] });
  const under = M.far ? null : M.mat('eaves', { tex: 'eaves', texM: [3.2, 1.6], cull: true });
  const ridge = M.mat('ridge', { color: RIDGE });
  const fascia = M.mat('fascia', { color: hex('#e6e0d0') });
  const pave = M.mat('pave', { color: PAVE });

  // the podium (the whole outline, to 24 m) and the taller wall blocks
  extrude(M, facade, D.main, -3, 24, { top: plain });
  M.colPrism(D.main, -3, 24, { topKind: 'roof' });
  for (const w of D.walls) {
    if (w.h <= 24.01) continue;
    extrude(M, facade, w.r, 20, w.h, { top: plain });
    M.colPrism(w.r, 20, w.h, { topKind: 'roof' });
  }
  // the roofs: curved hipped roofs (skirts: low, wide eaves) on each roof part's oriented rectangle
  for (const r of D.roofs) {
    const [cx, cz, hx, hz, ang] = r.o;
    const low = r.h <= 1.5 || r.k === 'skillion';
    M.with(() => {
      M.translate(cx, 0, cz); M.rotateY(ang);
      const out = low ? 1.2 : Math.min(3.2, 0.25 * Math.min(hx, hz) + 1.2);   // the eave's overhang
      const h = low ? 1.6 : r.h, A = Math.max(hx, hz) === hx;
      const ex = hx + out, ez = hz + out;
      // (curvedHipRoof's ridge runs along x: turn the rectangle so its long side is x)
      M.with(() => {
        if (!A) M.rotateY(90);
        const lx = A ? ex : ez, lz = A ? ez : ex;
        curvedHipRoof(M, tiles, lx, lz, r.y0 - (low ? 0.2 : 0.4), h + (low ? 0 : 0.6), {
          sag: low ? 0.1 : 0.2, lift: M.far ? 0 : Math.min(1.6, 0.18 * lz + 0.4), nSlope: M.near ? 3 : 2, nEave: M.near ? 4 : 2,
          fascia: M.far ? null : fascia, fasciaH: 0.45, ridge: M.far || low ? null : ridge, ridgeW: 0.45, under: M.near ? under : null,
        });
      });
      if (!low) M.colBox(-hx, r.y0, -hz, hx, r.y0 + r.h * 0.6, hz, { topKind: 'roof' });
    });
  }
  // the forecourt to the square (east): a wide paved apron
  polyFill(M, pave, rect(92, -40, 130, 110), 0.05);

  M.footprint(D.main);
  M.solid(D.main);
  M.proxy(D.main, 34);
  M.spot('star', [32.3, 62, 38]);
  M.spot('view', [260, 4, 40]);
}
