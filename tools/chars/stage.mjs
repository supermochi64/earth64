// The select screen's stage (our own geometry): a round two-step dais with a checkered top ring, a red velvet
// rim and four little spot plates where the characters stand. Local meshes for build.mjs (model units, no part).
import { Mesh } from './kit.mjs';

export const STAGE_SPOTS = [-330, -110, 110, 330];   // x of the four characters (model units = game units here)

/** the stage in its own frame (y up, the front faces +z), triangles with colours; normals computed by build */
export function stageMeshes() {
  const m = new Mesh(null);
  const seg = 40;
  const ring = (r0, r1, y0, y1, colA, colB, checker = 0) => {
    // a ring band: top (y1) from r0 to r1, and the outer wall from y1 down to y0
    for (let i = 0; i < seg; i++) {
      const a0 = (2 * Math.PI * i) / seg, a1 = (2 * Math.PI * (i + 1)) / seg;
      const col = checker && i % 2 ? colB : colA;
      const P = (r, a, y) => [Math.sin(a) * r, y, Math.cos(a) * r];
      if (r0 > 0) {
        const q = [m.v(P(r0, a0, y1), col), m.v(P(r1, a0, y1), col), m.v(P(r1, a1, y1), col), m.v(P(r0, a1, y1), col)];
        m.quad(q[0], q[1], q[2], q[3]);
      } else {
        const c = m.v([0, y1, 0], col), b = m.v(P(r1, a0, y1), col), d = m.v(P(r1, a1, y1), col);
        m.tri(c, b, d);
      }
      const wc = checker ? colA : colB;
      const w = [m.v(P(r1, a0, y1), wc), m.v(P(r1, a0, y0), wc), m.v(P(r1, a1, y0), wc), m.v(P(r1, a1, y1), wc)];
      m.quad(w[0], w[1], w[2], w[3]);
    }
  };
  const top = 60;
  ring(0, 380, top - 6, top, [236, 214, 160], [196, 64, 52]);              // the inner floor (warm wood)
  ring(380, 470, top - 26, top, [240, 240, 236], [52, 56, 140], 1);       // the checkered ring
  ring(470, 520, top - 30, top - 4, [180, 36, 44], [150, 26, 36]);        // the red rim (lower)
  ring(520, 640, 0, top - 30, [70, 82, 150], [52, 60, 120]);              // the bottom step
  // spot plates: small gold discs under each character
  for (const x of [-330, -110, 110, 330]) {
    const n = 16, r = 70, y = top + 1;
    const c = m.v([x, y, 0], [250, 214, 90]);
    const pts = [];
    for (let i = 0; i < n; i++) { const a = (2 * Math.PI * i) / n; pts.push(m.v([x + Math.sin(a) * r, y, Math.cos(a) * r], i % 2 ? [236, 190, 70] : [250, 214, 90])); }
    for (let i = 0; i < n; i++) m.tri(c, pts[i], pts[(i + 1) % n]);
  }
  // to build's local-mesh shape: tris with p, n (flat-ish smooth by colour), c
  const tris = [];
  for (let i = 0; i < m.indices.length; i += 3) {
    const ids = [m.indices[i], m.indices[i + 1], m.indices[i + 2]];
    const p = ids.map((k) => [m.positions[k * 3], m.positions[k * 3 + 1], m.positions[k * 3 + 2]]);
    const e1 = p[1].map((v, k) => v - p[0][k]), e2 = p[2].map((v, k) => v - p[0][k]);
    const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    const l = Math.hypot(...n) || 1;
    tris.push({ p, n: [0, 1, 2].map(() => n.map((v) => v / l)), c: [m.colors[ids[0] * 3], m.colors[ids[0] * 3 + 1], m.colors[ids[0] * 3 + 2]], uv: null });
  }
  return [{ tris, texture: null }];
}
