// A tiny anti-aliased painter for the small eye textures: shapes are signed-distance functions in texel units,
// painted with 4x4 coverage sampling. Output { w, h, data: RGBA8 }; alpha 0 = the lit skin shows through
// (the game blends the texture over the shade by its alpha, like Mario's eyes).
export class Canvas {
  constructor(w, h) { this.w = w; this.h = h; this.data = new Uint8Array(w * h * 4); }
  /** paint colour [r,g,b,a] (0..255) where sdf(x, y) < 0 (x, y in texels, y down) */
  /** paint col over the canvas where sdf < 0; erase: cut to col (its alpha too, e.g. transparent skin) instead */
  fill(sdf, col, { aa = 4, erase = false } = {}) {
    const { w, h, data } = this;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let cov = 0;
      for (let j = 0; j < aa; j++) for (let i = 0; i < aa; i++) if (sdf(x + (i + 0.5) / aa, y + (j + 0.5) / aa) < 0) cov++;
      if (!cov) continue;
      if (erase) {
        const a = cov / (aa * aa), k = (y * w + x) * 4;
        for (let c = 0; c < 4; c++) data[k + c] = Math.round(data[k + c] * (1 - a) + (c < 3 ? col[c] : col[3] ?? 255) * a);
        continue;
      }
      const a = (cov / (aa * aa)) * (col[3] ?? 255) / 255, k = (y * w + x) * 4;
      const da = data[k + 3] / 255, oa = a + da * (1 - a);
      for (let c = 0; c < 3; c++) data[k + c] = Math.round(oa ? (col[c] * a + data[k + c] * da * (1 - a)) / oa : 0);
      data[k + 3] = Math.round(oa * 255);
    }
    return this;
  }
  /** erase (alpha -> 0) where sdf < 0 */
  clear(sdf) {
    const { w, h, data } = this;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (sdf(x + 0.5, y + 0.5) < 0) data[(y * w + x) * 4 + 3] = 0;
    return this;
  }
  get tex() { return { w: this.w, h: this.h, data: this.data }; }
}

// signed distance helpers (texel space)
export const ellipse = (cx, cy, rx, ry, rot = 0) => (x, y) => {
  const c = Math.cos(rot), s = Math.sin(rot), dx = x - cx, dy = y - cy;
  const u = (dx * c + dy * s) / rx, v = (-dx * s + dy * c) / ry;
  return (Math.hypot(u, v) - 1) * Math.min(rx, ry);
};
export const segment = (ax, ay, bx, by, r) => (x, y) => {
  const px = x - ax, py = y - ay, dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, (px * dx + py * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(px - dx * t, py - dy * t) - r;
};
/** a quadratic arc through a, control c, b (as a polyline of segments) */
export const arc = (ax, ay, cx, cy, bx, by, r, n = 10) => {
  const pts = [];
  for (let i = 0; i <= n; i++) { const t = i / n, u = 1 - t; pts.push([u * u * ax + 2 * u * t * cx + t * t * bx, u * u * ay + 2 * u * t * cy + t * t * by]); }
  const segs = pts.slice(1).map((p, i) => segment(pts[i][0], pts[i][1], p[0], p[1], r));
  return (x, y) => Math.min(...segs.map((f) => f(x, y)));
};
export const union = (...f) => (x, y) => Math.min(...f.map((g) => g(x, y)));
export const inter = (...f) => (x, y) => Math.max(...f.map((g) => g(x, y)));
export const minus = (a, b) => (x, y) => Math.max(a(x, y), -b(x, y));
export const halfY = (y0, below = true) => (x, y) => (below ? y0 - y : y - y0);
