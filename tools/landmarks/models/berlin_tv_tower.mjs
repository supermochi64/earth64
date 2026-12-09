// The Berlin TV Tower (Fernsehturm, 1969) at Alexanderplatz, 368 m: the tapering concrete shaft (32 m at the base,
// 9.5 m at 198 m), the steel sphere (32 m) with its window band and the revolving restaurant, the red-and-white
// antenna to the tip, the folded-roof pavilion round the foot. Too tall for the level at 1:1: modelled at full size,
// applyLandmarks scales it uniformly (the documented policy). Model frame: the shaft's axis at the origin.
// OSM way 556435241 (the shaft's foot, 30 m).
import { prism, lathe, ngon, rect } from '../lib/shapes.mjs';
import { cylinder } from '../lib/facade.mjs';
import { Canvas, hex, scale } from '../lib/tex.mjs';

export const SPEC = {
  id: 'berlin_tv_tower', name: 'Berlin TV Tower', wikidata: 'Q151356',
  lat: 52.52082, lon: 13.409422, bearing: 0, heightM: 368,
  osm: ['way/556435241'], refRadius: 60,
  lodM: { near: 60, mid: 180, far: 450 },
  fit: { maxShiftM: 5, maxTurnDeg: 4 },
};

const SHAFT = hex('#d9d9d5'), SPHERE = hex('#b9bec2'), WIN = hex('#3a4146'), RED = hex('#c8312b'), WHITE = hex('#f0f0ec');

export function build(M) {
  M.tex('sphere', () => {
    // the sphere's facets: the triangular steel panels (the famous "Pope's revenge" cross reflection aside)
    const c = new Canvas(32, 32, SPHERE);
    c.map((x, y, col) => ((x + y) % 8 < 1 || (x - y + 64) % 8 < 1 ? scale(col, 0.8) : scale(col, 0.98 + 0.08 * Math.sin(x * 0.4))));
    c.fmt = 'ci4'; return c;
  });
  M.tex('mast', () => { const c = new Canvas(16, 32, WHITE); // (16 wide: a CI4 row under 8 bytes is never loaded)
   c.map((x, y) => (Math.floor(y / 8) % 2 ? RED : WHITE)); c.fmt = 'ci4'; return c; });
  const shaft = M.mat('shaft', { color: SHAFT });
  const sphereM = M.mat('sphere', { tex: 'sphere', texM: [6, 6] });
  const win = M.mat('win', { color: WIN });
  const mast = M.mat('mast', { tex: 'mast', texM: [2, 16] });
  const pav = M.mat('pav', { color: hex('#cfd0cc') });
  const segs = M.near ? 16 : M.mid ? 12 : 8;
  // the shaft: a slender cone from 32 m to 9.5 m at 198 m (slightly concave)
  lathe(M, shaft, [[16, -2], [13.5, 30], [10.5, 100], [6.2, 190], [4.75, 198]], { segs });
  // the sphere (centre 213 m, 32 m): the panelled shell, the window bands of the deck and the restaurant
  const prof = []; const NR = M.near ? 10 : M.mid ? 7 : 5;
  for (let k = 0; k <= NR; k++) { const t = -Math.PI / 2 + (k * Math.PI) / NR; prof.push([Math.max(0.5, 16 * Math.cos(t)), 213 + 16 * Math.sin(t)]); }
  lathe(M, sphereM, prof, { segs: M.near ? 20 : segs, uvU: 100 });
  if (!M.far) { cylinder(M, win, 16.05, 202.2, 204.2, M.near ? 20 : 12, { r1: 16.3 }); cylinder(M, win, 16.35, 206.2, 208.4, M.near ? 20 : 12, { r1: 16.05 }); }
  // the antenna: a stub, then the red and white mast to 368 m
  lathe(M, shaft, [[4, 228], [2.6, 248]], { segs: 8 });
  prism(M, mast, 6, 1.3, 248, 335, { r1: 0.9 });
  prism(M, mast, 6, 0.9, 335, 368, { r1: 0.25 });
  // the pavilion at the foot: a ring of folded concrete roofs
  if (!M.far) for (let k = 0; k < 6; k++) M.with(() => { M.rotateY(k * 60); M.translate(24, 0, 0); prism(M, pav, 4, 9, -1, 7, { a0: 45, top: pav }); });
  M.colPrism(ngon(12, 15, 0), -2, 198, { topKind: 'roof' });
  M.footprint(ngon(16, 15, 0));
  M.solid(ngon(12, 34, 0));
  M.proxy(ngon(12, 15, 0), 198);
  M.spot('view', [0, 1.7, 120]);
  void rect;
}
