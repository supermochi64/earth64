// The island door's sliding leaves (the Little St. James temple's north door: tools/landmarks/models/lsj_temple.mjs,
// base/src/earth64/e64_temple.c). Two heavy bronze leaves in the arch, 0.3 m in from the facade: lapis panels in gilded
// frames (the facade's own blue, white and gold) and a gilded sun split down the seam. They slide apart into pockets in
// the wall. Door frame, metres: x across (the seam at 0), y up from the threshold, z out of the facade (the leaves'
// face at -DOOR.recess). Leaf "l" spans x -DOOR.leafW..0, "r" is its mirror. A leaf reaches DOOR.tuck past the jamb
// into the wall and rises above the arch: the masonry hides both.
import { Room } from './kit.mjs';
import { Canvas, hex, mix, scale, noise2 } from '../../../tools/landmarks/lib/tex.mjs';

export const DOOR = { halfW: 1.8, tuck: 0.12, recess: 0.3, thick: 0.22, height: 6.9, travel: 1.74, sunY: 3.3, sunR: 0.62 };
const LAPIS = hex('#22468a'), LAPIS_D = hex('#152c5c'), GOLD = hex('#e8b440'), GOLD_D = hex('#9c6c18'), BRONZE = hex('#7a5524');

function leaf(M) {
  const { halfW, tuck, recess, thick, height, sunY, sunR } = DOOR;
  M.tex('panel', () => {
    // a lapis panel in its gilded frame: a sunk field (shadowed along the top and the left edge), a gilded lozenge
    // with a rosette, rivets in the corners
    const c = new Canvas(64, 64, LAPIS), N = noise2(5);
    c.map((x, y, p) => scale(p, 0.92 + 0.12 * N(x / 6, y / 9) + 0.08 * (1 - y / 63)));
    c.rect(0, 0, 64, 3, scale(LAPIS_D, 0.75)); c.rect(0, 0, 3, 64, scale(LAPIS_D, 0.8));
    c.rect(0, 61, 64, 3, mix(LAPIS, hex('#6f8fd0'), 0.5)); c.rect(61, 0, 3, 64, mix(LAPIS, hex('#6f8fd0'), 0.35));
    const dia = (r, w, col) => c.shape((x, y) => { const d = Math.abs(x - 32) + Math.abs(y - 32); return d <= r && d >= r - w; }, col);
    dia(25, 3, GOLD); dia(22, 1, GOLD_D); dia(13, 2, mix(GOLD, GOLD_D, 0.35));
    c.ellipse(32, 32, 5.5, 5.5, GOLD); c.ellipse(32, 32, 2.6, 2.6, GOLD_D); c.ellipse(31.2, 31.2, 1.1, 1.1, hex('#fff2b8'));
    for (const [x, y] of [[9, 9], [55, 9], [9, 55], [55, 55]]) { c.ellipse(x, y, 2.4, 2.4, GOLD_D); c.ellipse(x - 0.5, y - 0.5, 1.5, 1.5, GOLD); }
    c.fmt = 'ci4'; return c;
  });
  M.tex('sun', () => {
    // the gilded sun on the seam: rays round a boss
    const c = new Canvas(32, 32, GOLD);
    c.map((x, y) => {
      const dx = x + 0.5 - 16, dy = y + 0.5 - 16, r = Math.hypot(dx, dy), a = Math.atan2(dy, dx);
      const ray = Math.cos(a * 12) > 0.15 ? 1 : 0.72;
      let s = r < 6 ? 1.12 - r * 0.02 : r < 7.2 ? 0.62 : ray * (1.05 - r * 0.012);
      if (r > 14.6) s = 0.6;
      return scale(GOLD, s);
    });
    c.fmt = 'ci4'; return c;
  });
  const panel = M.mat('panel', { tex: 'panel', texM: [1, 1], cms: 2, cmt: 2 });
  const sun = M.mat('sun', { tex: 'sun', texM: [1, 1], cms: 2, cmt: 2, lum: 1.12 });
  const gold = M.mat('gold', { color: mix(GOLD, BRONZE, 0.25), lum: 1.05 });
  const goldD = M.mat('goldD', { color: mix(GOLD_D, BRONZE, 0.4) });
  const bronze = M.mat('bronze', { color: scale(BRONZE, 0.8) });

  const x0 = -halfW - tuck, z = -recess, zb = -recess - thick, zr = z + 0.045;   // (frame raised 4.5 cm)
  const SO = [x0, -halfW + 0.16], SI = [-0.17, 0];                                  // the outer / inner stile (x)
  const rails = [[0, 0.32], [1.72, 1.9], [3.2, 3.4], [4.8, 4.98], [6.38, height]];   // (y)
  // the panels: textured, sunk between the rails
  for (let k = 0; k + 1 < rails.length; k++) {
    const y0 = rails[k][1], y1 = rails[k + 1][0], a = SO[1], b = SI[0];
    M.quad(panel, [a, y0, z], [b, y0, z], [b, y1, z], [a, y1, z], { uv: [[0, 1], [1, 1], [1, 0], [0, 0]] });
  }
  // a raised gilded bar: its face, and the sides that show (into the panels; the seam's and the jamb's edges)
  const bar = (xa, xb, ya, yb, sides) => {
    M.quad(gold, [xa, ya, zr], [xb, ya, zr], [xb, yb, zr], [xa, yb, zr]);
    if (sides.top) M.quad(goldD, [xa, yb, zr], [xb, yb, zr], [xb, yb, z], [xa, yb, z]);
    if (sides.bottom) M.quad(goldD, [xb, ya, zr], [xa, ya, zr], [xa, ya, z], [xb, ya, z]);
    if (sides.left) M.quad(goldD, [xa, ya, z], [xa, ya, zr], [xa, yb, zr], [xa, yb, z]);
    if (sides.right) M.quad(goldD, [xb, ya, zr], [xb, ya, z], [xb, yb, z], [xb, yb, zr]);
  };
  bar(SO[0], SO[1], 0, height, { right: true });
  bar(SI[0], SI[1], 0, height, { left: true });
  rails.forEach(([ya, yb], k) => bar(SO[1], SI[0], ya, yb, { top: k + 1 < rails.length, bottom: k > 0 }));
  // the leaf's own edge at the seam (seen as the leaves part), its back, its foot
  M.quad(bronze, [0, 0, zr], [0, 0, zb], [0, height, zb], [0, height, zr]);
  M.quad(bronze, [0, 0, zb], [x0, 0, zb], [x0, height, zb], [0, height, zb]);
  // the half sun on the seam: a gilded disc raised over the stile and the rail, its rim
  const n = 8, zs = zr + 0.06;
  const P = (k, r) => { const a = Math.PI / 2 + (Math.PI * k) / n; return [Math.cos(a) * r, sunY + Math.sin(a) * r]; };
  for (let k = 0; k < n; k++) {
    const [ax, ay] = P(k, sunR), [bx, by] = P(k + 1, sunR);
    const uv = (x, y) => [0.5 + x / (2 * sunR) * 0.94, 0.5 - (y - sunY) / (2 * sunR) * 0.94];
    M.tri(sun, { p: [0, sunY, zs], uv: uv(0, sunY) }, { p: [ax, ay, zs], uv: uv(ax, ay) }, { p: [bx, by, zs], uv: uv(bx, by) });
    M.quad(goldD, [ax, ay, zr], [bx, by, zr], [bx, by, zs], [ax, ay, zs]);
  }
  M.quad(bronze, [0, sunY - sunR, zs], [0, sunY - sunR, zr], [0, sunY + sunR, zr], [0, sunY + sunR, zs]);
}

export function buildDoorLeaf(mirror) {
  const M = new Room(mirror ? 'door_r' : 'door_l', { neutral: true, ambTop: [0.6, 0.58, 0.56], ambBottom: [0.34, 0.31, 0.3] });
  M.with(() => { if (mirror) M.mirrorX(); leaf(M); });
  return M;
}
